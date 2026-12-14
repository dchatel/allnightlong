"""ASTAP (Han Kleijn, hnsky.org, licence MPL 2.0) : calage astrométrique des images sans FITS.

ASTAP n'est pas embarqué. L'app télécharge, à la demande de l'utilisateur, la version en ligne de
commande (astap_cli, quelques centaines de ko) et la base d'étoiles D05 (≈ 100 Mo, champs de 0,6° et
plus) depuis SourceForge, dans son dossier de données (`astap/`), sans installateur ni droits
administrateur. Une installation existante d'ASTAP peut être utilisée à la place.
"""
import os
import platform
import re
import shutil
import stat
import subprocess
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Callable, Optional

DOWNLOAD_BASE = "https://downloads.sourceforge.net/project/astap-program/"
DATABASE_FILE = "star_databases/d05_star_database.zip"
DATABASE_NAME = "D05"
CHUNK = 256 * 1024
SOLVE_TIMEOUT_S = 180
# Rayon de recherche autour de la cible donnée en indice (degrés), sinon recherche aveugle
HINT_RADIUS_DEG = 30
BLIND_RADIUS_DEG = 180
# Nombre d'étoiles retenues dans l'image : ASTAP par défaut (500), puis moins si rien n'est trouvé. Une
# nébuleuse brillante ou un cadrage paysage peuvent faire échouer la première tentative (essais sur M 42)
STAR_LIMITS = (None, 200)
# Fichiers d'une base d'étoiles : « d05_0101.1476 », « d50_3412.1476 »…
DATABASE_PATTERN = re.compile(r"^([a-z]\d\d)_\d{4}\.\d+$", re.IGNORECASE)


class AstapError(Exception):
    pass


def program_file() -> str:
    """Zip de la version en ligne de commande adaptée à ce système."""
    system, machine = platform.system(), platform.machine().lower()
    arm = machine in ("arm64", "aarch64")
    if system == "Windows":
        return "windows_installer/" + ("astap_command-line_version_win11_aarch64.zip" if arm else "astap_command-line_version_win64.zip")
    if system == "Darwin":
        return "macOS installer/" + ("astap_command-line_version_macOS_M1.zip" if arm else "astap_command-line_version_macOS_x86_64.zip")
    return "linux_installer/" + ("astap_command-line_version_Linux_aarch64.zip" if arm else "astap_command-line_version_Linux_amd64.zip")


def download_url(file: str) -> str:
    return DOWNLOAD_BASE + urllib.request.quote(file)


def remote_size(file: str, user_agent: str, context) -> Optional[int]:
    """Taille d'un fichier à télécharger (en-tête seulement, après la redirection vers un miroir)."""
    request = urllib.request.Request(download_url(file), method="HEAD", headers={"User-Agent": user_agent})
    try:
        with urllib.request.urlopen(request, timeout=15, context=context) as response:
            length = response.headers.get("Content-Length")
            return int(length) if length else None
    except OSError:
        return None


# ---------- Où est ASTAP ----------
EXECUTABLE_NAMES = ("astap_cli.exe", "astap.exe") if platform.system() == "Windows" else ("astap_cli", "astap")

def find_executable(folder: Path) -> Optional[Path]:
    """L'exécutable d'ASTAP dans un dossier (ou ses sous-dossiers proches) ; la version en ligne de commande d'abord."""
    if folder.is_file():
        return folder if folder.name.lower() in EXECUTABLE_NAMES else None
    if not folder.is_dir():
        return None
    for name in EXECUTABLE_NAMES:
        for candidate in [folder / name, *folder.glob(f"*/{name}"), *folder.glob(f"*/*/{name}")]:
            if candidate.is_file():
                return candidate
    return None


def find_database(*folders: Path) -> Optional[tuple]:
    """(dossier, nom) de la première base d'étoiles trouvée, par exemple (…/astap/db, « D05 »)."""
    for folder in folders:
        if not folder or not folder.is_dir():
            continue
        for candidate in [folder, *[p for p in folder.iterdir() if p.is_dir()]]:
            for item in candidate.iterdir():
                match = DATABASE_PATTERN.match(item.name)
                if match:
                    return candidate, match.group(1).upper()
    return None


def common_installs() -> list:
    """Emplacements habituels d'une installation d'ASTAP faite à la main."""
    system = platform.system()
    if system == "Windows":
        roots = [os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")]
        return [Path(root) / "astap" for root in roots if root]
    if system == "Darwin":
        return [Path("/Applications/ASTAP.app/Contents/MacOS"), Path("/usr/local/opt/astap")]
    return [Path("/opt/astap"), Path("/usr/local/opt/astap"), Path("/usr/bin")]


def status(managed_dir: Path, custom: str) -> dict:
    """État d'ASTAP : celui installé par l'app, sinon le dossier choisi, sinon une installation habituelle."""
    sources = [("managed", managed_dir / "bin", managed_dir / "db")]
    if custom:
        sources.insert(0, ("custom", Path(custom), Path(custom)))
    sources += [("found", folder, folder) for folder in common_installs()]
    for origin, program_dir, db_dir in sources:
        executable = find_executable(program_dir)
        if not executable:
            continue
        # La base est d'habitude à côté du programme ; sur macOS et Linux, aussi dans /usr/local/opt/astap
        database = find_database(db_dir, executable.parent, Path("/usr/local/opt/astap"), Path("/opt/astap"))
        return {
            "installed": database is not None,
            "origin": origin,
            "executable": str(executable),
            "databaseDir": str(database[0]) if database else "",
            "database": database[1] if database else "",
            "problem": "" if database else "Base d'étoiles introuvable à côté du programme.",
        }
    return {"installed": False, "origin": "", "executable": "", "databaseDir": "", "database": "", "problem": ""}


# ---------- Installation par l'app ----------
def install(managed_dir: Path, user_agent: str, context, progress: Callable[[int, int, str], None]):
    """Télécharge et décompresse le programme puis la base D05 dans managed_dir (bin/ et db/)."""
    files = [(program_file(), "bin", "Programme ASTAP"), (DATABASE_FILE, "db", f"Base d'étoiles {DATABASE_NAME}")]
    sizes = [remote_size(file, user_agent, context) or 0 for file, _, _ in files]
    total = sum(sizes)
    done = 0
    staging = managed_dir.with_name(managed_dir.name + ".nouveau")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    try:
        for (file, folder, label), size in zip(files, sizes):
            archive = staging / Path(file).name
            request = urllib.request.Request(download_url(file), headers={"User-Agent": user_agent})
            with urllib.request.urlopen(request, timeout=60, context=context) as response, open(archive, "wb") as out:
                while True:
                    chunk = response.read(CHUNK)
                    if not chunk:
                        break
                    out.write(chunk)
                    done += len(chunk)
                    progress(done, max(total, done), f"Téléchargement : {label}")
            progress(done, max(total, done), f"Décompression : {label}")
            target = staging / folder
            target.mkdir(exist_ok=True)
            with zipfile.ZipFile(archive) as zipped:
                for member in zipped.infolist():
                    # Pas de chemin qui sorte du dossier de destination
                    destination = (target / member.filename).resolve()
                    if not str(destination).startswith(str(target.resolve())):
                        raise AstapError(f"Archive {Path(file).name} : chemin refusé ({member.filename}).")
                zipped.extractall(target)
            archive.unlink()
        executable = find_executable(staging / "bin")
        if not executable:
            raise AstapError("Le programme ASTAP est introuvable dans l'archive téléchargée.")
        prepare_executable(executable)
        if not find_database(staging / "db"):
            raise AstapError("La base d'étoiles est introuvable dans l'archive téléchargée.")
        # Remplace l'installation précédente d'un coup, une fois tout vérifié
        shutil.rmtree(managed_dir, ignore_errors=True)
        staging.rename(managed_dir)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise


def prepare_executable(executable: Path):
    """Rend le programme exécutable ; sur macOS, retire la quarantaine et le signe localement (puces Apple)."""
    if platform.system() == "Windows":
        return
    executable.chmod(executable.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    if platform.system() == "Darwin":
        for command in (["xattr", "-dr", "com.apple.quarantine", str(executable)], ["codesign", "--force", "-s", "-", str(executable)]):
            try:
                subprocess.run(command, capture_output=True, timeout=30)
            except OSError:
                pass


def uninstall(managed_dir: Path):
    shutil.rmtree(managed_dir, ignore_errors=True)


# ---------- Calage ----------
def read_ini(path: Path) -> dict:
    """Fichier .ini d'ASTAP : « CLÉ= valeur   // commentaire »."""
    values = {}
    for line in path.read_text(encoding="latin-1", errors="replace").splitlines():
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip().upper()] = value.split("//", 1)[0].strip()
    return values


def run_astap(executable: str, database_dir: str, image: Path, hint: Optional[tuple],
              star_limit: Optional[int], started: float) -> dict:
    """Une tentative d'ASTAP ; renvoie le contenu de son fichier .ini."""
    with tempfile.TemporaryDirectory(prefix="allnightlong-astap-") as tmp:
        base = Path(tmp) / "solution"
        command = [executable, "-f", str(image), "-fov", "0", "-z", "0", "-d", database_dir, "-o", str(base)]
        if hint:
            ra, dec = hint
            command += ["-ra", f"{(ra / 15) % 24:.6f}", "-spd", f"{dec + 90:.6f}", "-r", str(HINT_RADIUS_DEG)]
        else:
            command += ["-r", str(BLIND_RADIUS_DEG)]
        if star_limit:
            command += ["-s", str(star_limit)]
        remaining = SOLVE_TIMEOUT_S - (time.monotonic() - started)
        if remaining <= 0:
            raise AstapError(f"ASTAP n'a pas trouvé de solution en {SOLVE_TIMEOUT_S // 60} minutes.")
        try:
            run = subprocess.run(command, capture_output=True, timeout=remaining, cwd=tmp,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.TimeoutExpired:
            raise AstapError(f"ASTAP n'a pas trouvé de solution en {SOLVE_TIMEOUT_S // 60} minutes.")
        except OSError as err:
            raise AstapError(f"ASTAP ne démarre pas : {err}")
        ini = base.with_suffix(".ini")
        if not ini.is_file():
            detail = (run.stderr or run.stdout or b"").decode("utf-8", "replace").strip().splitlines()
            raise AstapError("ASTAP n'a rien répondu" + (f" : {detail[-1]}" if detail else "."))
        return read_ini(ini)


def solve(executable: str, database_dir: str, image: Path, width: int, height: int,
          hint: Optional[tuple] = None) -> dict:
    """Calage d'une image par ASTAP, dans la convention de l'app (pixels à partir de 1, première ligne en haut).

    hint : (ascension droite, déclinaison) en degrés, la cible de l'observation, pour chercher autour.
    """
    started = time.monotonic()
    for limit in STAR_LIMITS:
        values = run_astap(executable, database_dir, image, hint, limit, started)
        if values.get("PLTSOLVD", "F").upper() == "T":
            break
    seconds = time.monotonic() - started

    if values.get("PLTSOLVD", "F").upper() != "T":
        reason = values.get("ERROR") or values.get("WARNING") or ""
        raise AstapError(
            "ASTAP n'a pas trouvé de solution" + (f" ({reason})" if reason else "") + ". "
            "Causes fréquentes : trop peu d'étoiles, image très recadrée (champ sous 0,6° pour la base D05), "
            "ou cible de l'observation éloignée du champ."
        )
    try:
        crpix = [float(values["CRPIX1"]), float(values["CRPIX2"])]
        crval = [float(values["CRVAL1"]), float(values["CRVAL2"])]
        cd = [[float(values["CD1_1"]), float(values["CD1_2"])], [float(values["CD2_1"]), float(values["CD2_2"])]]
    except (KeyError, ValueError):
        raise AstapError("Réponse d'ASTAP incomplète (matrice de calage absente).")
    # ASTAP compte les lignes depuis le bas (convention FITS) : l'app les compte depuis le haut
    crpix[1] = height + 1 - crpix[1]
    cd = [[cd[0][0], -cd[0][1]], [cd[1][0], -cd[1][1]]]
    return {"width": width, "height": height, "crval": crval, "crpix": crpix, "cd": cd, "seconds": seconds}

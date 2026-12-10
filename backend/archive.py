"""Archive complète : la base et toutes les images dans un seul fichier ZIP, et sa restauration.

Contenu de l'archive :
    manifest.json     ce qui a été archivé (version, date, comptes, images et leur chemin d'origine)
    allnightlong.db   copie de la base
    images/…          images du dossier des images, avec leur arborescence
    images/_externes/<lecteur>/…   images rangées ailleurs (autre dossier, autre disque)

Les FITS ne sont pas archivés : le calage est dans la base, et un empilement pèse des dizaines de Mo.
Ce module ne touche ni à la base vivante ni aux réglages : main.py s'en charge.
"""
import json
import os
import zipfile
import zlib
from datetime import datetime
from pathlib import Path, PureWindowsPath
from typing import Callable, Optional

ARCHIVE_FORMAT = 1
MANIFEST = "manifest.json"
DATABASE = "allnightlong.db"
IMAGES = "images/"
EXTERNAL = "images/_externes/"
# Les images rangées ailleurs rejoignent ce sous-dossier du dossier des images à la restauration
IMPORTED_FOLDER = "Importées"

# Déjà compressés : stockés tels quels (rapide) ; le reste (base, TIFF) est compressé
STORED_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
CHUNK = 1024 * 1024

Progress = Callable[[int, int, str], None]


class ArchiveError(Exception):
    """Archive illisible, d'une autre application ou d'une version plus récente."""


def archive_name(stored: str, full: str) -> str:
    """Nom dans l'archive : chemin relatif au dossier des images, sinon rangé sous _externes/<lecteur>/."""
    if not os.path.isabs(stored):
        return IMAGES + Path(stored).as_posix()
    path = PureWindowsPath(full)
    drive = path.drive.rstrip(":").strip("\\/").replace("\\", "/") or "racine"
    if path.drive.startswith("\\\\"):
        drive = "_reseau/" + drive
    return EXTERNAL + "/".join([drive, *path.parts[1:]])


def plan(images: list) -> dict:
    """Ce que contiendra l'archive. images : [{"stored", "full"}] (chemins de la base, puis complets)."""
    found, missing, seen = [], [], set()
    total = 0
    for image in images:
        full = image["full"]
        if full in seen:
            continue
        seen.add(full)
        if not os.path.isfile(full):
            missing.append(full)
            continue
        size = os.path.getsize(full)
        total += size
        found.append({"stored": image["stored"], "full": full, "archive": archive_name(image["stored"], full), "size": size})
    return {"images": found, "missing": missing, "imagesBytes": total}


def export(destination: str, database_copy: str, contents: dict, info: dict, progress: Progress):
    """Écrit l'archive dans un fichier temporaire, puis le renomme : une archive à moitié écrite n'existe jamais."""
    images = contents["images"]
    total = sum(i["size"] for i in images) + os.path.getsize(database_copy)
    done = 0
    manifest = {
        "app": "All Night Long",
        "format": ARCHIVE_FORMAT,
        "createdAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        **info,
        "imagesBytes": contents["imagesBytes"],
        "images": [{"stored": i["stored"], "original": i["full"], "archive": i["archive"], "size": i["size"]} for i in images],
        "missing": contents["missing"],
    }
    temp = destination + ".tmp"
    try:
        with zipfile.ZipFile(temp, "w", allowZip64=True) as zf:
            zf.writestr(MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=1), compress_type=zipfile.ZIP_DEFLATED)
            progress(done, total, "Base de données")
            zf.write(database_copy, DATABASE, compress_type=zipfile.ZIP_DEFLATED)
            done += os.path.getsize(database_copy)
            for n, image in enumerate(images, 1):
                progress(done, total, f"Image {n} / {len(images)}")
                method = zipfile.ZIP_STORED if Path(image["full"]).suffix.lower() in STORED_SUFFIXES else zipfile.ZIP_DEFLATED
                zf.write(image["full"], image["archive"], compress_type=method)
                done += image["size"]
        os.replace(temp, destination)
    except BaseException:
        if os.path.exists(temp):
            os.remove(temp)
        raise
    progress(total, total, "Terminé")


def read_manifest(path: str, latest_schema: int) -> dict:
    """Manifeste d'une archive, vérifié : notre format, une base, une version de schéma que l'app connaît."""
    try:
        with zipfile.ZipFile(path) as zf:
            names = set(zf.namelist())
            if MANIFEST not in names or DATABASE not in names:
                raise ArchiveError("Ce fichier n'est pas une archive complète d'All Night Long.")
            manifest = json.loads(zf.read(MANIFEST).decode("utf-8"))
    except (zipfile.BadZipFile, json.JSONDecodeError, UnicodeDecodeError) as err:
        raise ArchiveError(f"Archive illisible : {err}")
    if manifest.get("app") != "All Night Long" or not isinstance(manifest.get("format"), int):
        raise ArchiveError("Ce fichier n'est pas une archive complète d'All Night Long.")
    if manifest["format"] > ARCHIVE_FORMAT or manifest.get("schemaVersion", 0) > latest_schema:
        raise ArchiveError("Cette archive vient d'une version plus récente d'All Night Long : mettez l'application à jour pour la restaurer.")
    return manifest


def _crc32(path: str) -> int:
    crc = 0
    with open(path, "rb") as f:
        while chunk := f.read(CHUNK):
            crc = zlib.crc32(chunk, crc)
    return crc


def _same_file(path: str, info: zipfile.ZipInfo) -> bool:
    return os.path.isfile(path) and os.path.getsize(path) == info.file_size and _crc32(path) == info.CRC


def _free_name(path: Path) -> Path:
    """« photo.jpg » occupé par un autre fichier → « photo (2).jpg », « photo (3).jpg »…"""
    n = 2
    while True:
        candidate = path.with_name(f"{path.stem} ({n}){path.suffix}")
        if not candidate.exists():
            return candidate
        n += 1


def restore_files(path: str, database_destination: str, images_folder: str, progress: Progress) -> dict:
    """Extrait la base (vers database_destination) et les images (vers images_folder).

    Renvoie {"paths": {chemin enregistré d'origine: nouveau chemin complet}, "restored", "skipped", "renamed"}.
    Une image rangée ailleurs à l'origine, toujours présente et identique, garde son chemin ; sinon elle rejoint
    Importées/ dans le dossier des images. Un fichier différent déjà présent n'est jamais écrasé.
    """
    folder = Path(images_folder)
    counts = {"restored": 0, "skipped": 0, "renamed": 0}
    paths = {}
    with zipfile.ZipFile(path) as zf:
        manifest = json.loads(zf.read(MANIFEST).decode("utf-8"))
        entries = [(image, zf.getinfo(image["archive"])) for image in manifest.get("images", [])]
        database = zf.getinfo(DATABASE)
        total = database.file_size + sum(info.file_size for _, info in entries)
        done = 0

        progress(done, total, "Base de données")
        with zf.open(database) as src, open(database_destination, "wb") as dst:
            while chunk := src.read(CHUNK):
                dst.write(chunk)
        done += database.file_size

        for n, (image, info) in enumerate(entries, 1):
            progress(done, total, f"Image {n} / {len(entries)}")
            done += info.file_size
            if image["archive"].startswith(EXTERNAL):
                if _same_file(image["original"], info):
                    counts["skipped"] += 1
                    paths[image["stored"]] = image["original"]
                    continue
                target = folder / IMPORTED_FOLDER / image["archive"][len(EXTERNAL):]
            else:
                target = folder / image["archive"][len(IMAGES):]
            if _same_file(str(target), info):
                counts["skipped"] += 1
            else:
                if target.exists():
                    target = _free_name(target)
                    counts["renamed"] += 1
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info) as src, open(target, "wb") as dst:
                    while chunk := src.read(CHUNK):
                        dst.write(chunk)
                counts["restored"] += 1
            paths[image["stored"]] = str(target)
    progress(total, total, "Terminé")
    return {"paths": paths, **counts}


class Job:
    """Opération longue (export, restauration) suivie par l'interface pendant qu'elle tourne."""

    def __init__(self):
        self.state: dict = {"kind": None, "status": "idle"}

    def start(self, kind: str):
        if self.state.get("status") == "running":
            raise ArchiveError("Une archive est déjà en cours de création ou de restauration.")
        self.state = {"kind": kind, "status": "running", "done": 0, "total": 0, "step": "Préparation"}

    def progress(self, done: int, total: int, step: str):
        self.state.update(done=done, total=total, step=step)

    def finish(self, result: Optional[dict] = None, error: str = ""):
        self.state.update(status="error" if error else "done", error=error, result=result or {})

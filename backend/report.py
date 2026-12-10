"""Fiches PDF compilées avec Typst.

L'interface prépare les données (textes mis en forme, calculs astronomiques) ; ici on ajoute ce que seul
le backend sait faire (images réduites, objets du catalogue dans le champ des images calées), puis Typst
compile un gabarit de data/report.

Typst ne lit que sous un dossier racine : chaque compilation se fait dans un dossier de travail qui
contient les gabarits, les données (jobs/) et les images réduites (images/, gardées en cache).
"""
import hashlib
import json
import shutil
import uuid
from pathlib import Path

import typst
from PIL import Image, ImageOps

import catalog

TEMPLATES = Path(__file__).parent / "data" / "report"

# Côté le plus long des images placées dans le PDF : assez pour l'impression, sans alourdir le fichier
MAIN_IMAGE_PX = 2000
THUMBNAIL_PX = 900
JPEG_QUALITY = 85
# Objets du catalogue cités pour une image calée
FIELD_OBJECTS = 15


class ReportError(Exception):
    """Gabarit qui ne compile pas, ou données inutilisables."""


def _reduced_image(path: str, max_px: int, cache: Path) -> str:
    """Copie JPEG réduite de l'image (en cache), nom relatif à la racine ; "" si l'image est illisible."""
    source = Path(path)
    try:
        stat = source.stat()
    except OSError:
        return ""
    key = hashlib.sha1(f"{source.resolve()}|{stat.st_mtime_ns}|{stat.st_size}|{max_px}".encode()).hexdigest()[:20]
    target = cache / f"{key}.jpg"
    if not target.exists():
        try:
            with Image.open(source) as image:
                image.draft("RGB", (max_px, max_px))  # JPEG : décodage déjà réduit, bien plus rapide
                image = ImageOps.exif_transpose(image)
                image.thumbnail((max_px, max_px))
                if image.mode not in ("RGB", "L"):
                    image = image.convert("RGB")
                temp = target.with_suffix(".tmp")
                image.save(temp, "JPEG", quality=JPEG_QUALITY, optimize=True)
                temp.replace(target)
        except (OSError, ValueError, Image.DecompressionBombError):
            return ""
    return f"/images/{target.name}"


def _field_objects(raw_wcs: dict) -> list:
    try:
        found = catalog.objects_in_field(raw_wcs)
    except (KeyError, ValueError, ZeroDivisionError, OSError):
        return []
    visible = [o for o in found if not o["faint"]][:FIELD_OBJECTS]
    return [" · ".join(filter(None, [o["name"], (o["commonNames"] or [""])[0]])) for o in visible]


def _prepare_images(observation: dict, all_images: bool, cache: Path):
    for image in observation.get("images", []):
        wanted = image.get("main") or all_images
        image["file"] = _reduced_image(image["path"], MAIN_IMAGE_PX if image.get("main") else THUMBNAIL_PX, cache) \
            if wanted and image.get("path") else ""
        wcs = image.get("wcs")
        if wcs:
            raw = wcs.pop("raw", None)
            wcs["objects"] = _field_objects(raw) if raw else []
        image.pop("path", None)


# Gabarit de chaque type de document
KINDS = {"observation": "observation.typ", "target": "target.typ", "period": "period.typ"}


def compile_report(kind: str, data: dict, work: Path) -> bytes:
    """PDF d'un document (data : voir frontend/src/lib/reportData.ts)."""
    if kind not in KINDS:
        raise ReportError(f"Type de document inconnu : {kind}")
    images = work / "images"
    jobs = work / "jobs"
    templates = work / "templates"
    for folder in (images, jobs, templates):
        folder.mkdir(parents=True, exist_ok=True)
    # Les gabarits sont recopiés à chaque fois : une mise à jour de l'app les remplace
    for template in TEMPLATES.glob("*.typ"):
        shutil.copyfile(template, templates / template.name)

    all_images = bool(data.get("options", {}).get("allImages"))
    observations = data.get("observations", [])
    if "observation" in data:
        observations = [data["observation"], *observations]
    for observation in observations:
        _prepare_images(observation, all_images, images)
    target = data.get("target")
    if target is not None:
        cover = target.pop("coverPath", "")
        target["cover"] = _reduced_image(cover, MAIN_IMAGE_PX, images) if cover else ""

    job = jobs / f"{uuid.uuid4().hex}.json"
    job.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    try:
        return typst.compile(str(templates / KINDS[kind]), root=str(work), sys_inputs={"data": f"/jobs/{job.name}"})
    except typst.TypstError as err:
        where = " | ".join(getattr(err, "trace", None) or [])
        raise ReportError(f"Gabarit PDF : {err}" + (f" ({where})" if where else ""))
    finally:
        job.unlink(missing_ok=True)

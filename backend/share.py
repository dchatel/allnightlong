"""Image prête à poster : l'image d'une observation dans un cadre (4:5, carré ou taille d'origine),
ajustée avec des marges noires ou recadrée, avec une ligne discrète en bas (cible, date, intégration)
et, au choix, la signature de l'auteur à droite.
"""
import io
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

# Instagram affiche au plus 1080 pixels de large
FRAMES = {"portrait": (1080, 1350), "square": (1080, 1080)}
# Taille d'origine : côté le plus long limité, pour un fichier raisonnable
ORIGINAL_MAX_PX = 6000
BACKGROUND = (0, 0, 0)
TEXT_COLOR = (165, 165, 165)


class ShareError(Exception):
    """Image illisible ou réglage inconnu."""


def _font(size: int):
    fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    for name in ("segoeui.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(str(fonts / name), size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def _fit(image: Image.Image, width: int, height: int, crop: bool) -> Image.Image:
    """L'image dans un cadre width × height : recadrée pour le remplir, ou entière sur fond noir."""
    if crop:
        return ImageOps.fit(image, (width, height), Image.Resampling.LANCZOS)
    copy = image.copy()
    copy.thumbnail((width, height), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (width, height), BACKGROUND)
    canvas.paste(copy, ((width - copy.width) // 2, (height - copy.height) // 2))
    return canvas


def compose(path: str, frame: str, fit: str, caption: str = "", signature: str = "") -> Image.Image:
    if frame not in (*FRAMES, "original") or fit not in ("fit", "crop"):
        raise ShareError("Réglage d'image inconnu")
    try:
        with Image.open(path) as source:
            source.draft("RGB", (ORIGINAL_MAX_PX, ORIGINAL_MAX_PX))
            image = ImageOps.exif_transpose(source).convert("RGB")
    except (OSError, ValueError, Image.DecompressionBombError) as err:
        raise ShareError(f"Image illisible : {err}")
    image.thumbnail((ORIGINAL_MAX_PX, ORIGINAL_MAX_PX), Image.Resampling.LANCZOS)

    width, height = FRAMES.get(frame, image.size)
    caption, signature = caption.strip(), signature.strip()
    # Bande noire en bas pour la ligne de texte : l'image ne passe jamais dessous
    band = round(width * 0.055) if caption or signature else 0
    if frame == "original":
        picture = image
        height = image.height + band
    else:
        picture = _fit(image, width, height - band, fit == "crop")
    canvas = Image.new("RGB", (width, height), BACKGROUND)
    canvas.paste(picture, ((width - picture.width) // 2, 0))

    if band:
        draw = ImageDraw.Draw(canvas)
        margin = round(width * 0.03)
        # Plus petit si la ligne et la signature se chevaucheraient (image étroite, texte long)
        size = max(12, round(band * 0.42))
        font = _font(size)
        while size > 9 and draw.textlength(caption, font=font) + draw.textlength(signature, font=font) + 3 * margin > width:
            size -= 1
            font = _font(size)
        middle = height - band / 2
        if caption:
            draw.text((margin, middle), caption, fill=TEXT_COLOR, font=font, anchor="lm")
        if signature:
            draw.text((width - margin, middle), signature, fill=TEXT_COLOR, font=font, anchor="rm")
    return canvas


def encode(image: Image.Image, fmt: str) -> bytes:
    """JPEG (enregistrement, aperçu) ou PNG (presse-papiers : le seul format d'image qu'il accepte)."""
    buffer = io.BytesIO()
    if fmt == "png":
        image.save(buffer, "PNG", optimize=False, compress_level=3)
    else:
        image.save(buffer, "JPEG", quality=92, subsampling=0, optimize=True)
    return buffer.getvalue()

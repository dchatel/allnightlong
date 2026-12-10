"""Calage astrométrique (WCS) des images, sans bibliothèque externe.

Le Seestar résout lui-même ses empilements : le FITS « Stacked_… » porte un calage en projection
gnomonique (RA---TAN, avec une petite correction de distorsion SIP que l'on ignore : quelques pixels
dans les coins, sans effet sur une superposition).

Convention des pixels, partout ici : coordonnées FITS à partir de 1, la **première ligne du FITS en
haut** de l'image. C'est ainsi que le Seestar range ses images : affichées dans ce sens, le nord est en
haut et l'est à gauche ; c'est aussi le sens de l'aperçu JPG et des images qu'on en tire.

Un calage (dict) : {"width", "height", "crval": [ra, dec], "crpix": [x, y], "cd": [[a, b], [c, d]]},
en degrés.
"""
import math
import struct
from pathlib import Path
from typing import Optional

# Proportions de l'image et du FITS : écart toléré (arrondis d'un redimensionnement)
ASPECT_TOLERANCE = 0.005


def wcs_from_header(header: dict) -> Optional[dict]:
    """Calage lu dans un en-tête FITS, ou None s'il n'y en a pas (pose isolée, FITS non résolu)."""
    def num(key: str, default: Optional[float] = None) -> Optional[float]:
        try:
            return float(header[key])
        except (KeyError, ValueError):
            return default

    if not str(header.get("CTYPE1", "")).startswith("RA---TAN") or not str(header.get("CTYPE2", "")).startswith("DEC--TAN"):
        return None
    width, height = num("NAXIS1"), num("NAXIS2")
    crval1, crval2, crpix1, crpix2 = num("CRVAL1"), num("CRVAL2"), num("CRPIX1"), num("CRPIX2")
    if None in (width, height, crval1, crval2, crpix1, crpix2):
        return None

    if num("CD1_1") is not None and num("CD2_2") is not None:
        cd = [[num("CD1_1", 0.0), num("CD1_2", 0.0)], [num("CD2_1", 0.0), num("CD2_2", 0.0)]]
    elif num("CDELT1") is not None and num("CDELT2") is not None:
        # Forme ancienne : échelles CDELT, puis matrice PC ou angle CROTA2
        cdelt1, cdelt2 = num("CDELT1"), num("CDELT2")
        if num("PC1_1") is not None:
            pc = [[num("PC1_1", 1.0), num("PC1_2", 0.0)], [num("PC2_1", 0.0), num("PC2_2", 1.0)]]
        else:
            rho = math.radians(num("CROTA2", 0.0))
            pc = [[math.cos(rho), -math.sin(rho) * cdelt2 / cdelt1], [math.sin(rho) * cdelt1 / cdelt2, math.cos(rho)]]
        cd = [[cdelt1 * pc[0][0], cdelt1 * pc[0][1]], [cdelt2 * pc[1][0], cdelt2 * pc[1][1]]]
    else:
        return None
    if cd[0][0] * cd[1][1] - cd[0][1] * cd[1][0] == 0:
        return None
    return {"width": int(width), "height": int(height), "crval": [crval1, crval2], "crpix": [crpix1, crpix2], "cd": cd}


def pixel_to_sky(wcs: dict, x: float, y: float) -> tuple:
    """(ascension droite, déclinaison) en degrés du pixel FITS (x, y)."""
    (a, b), (c, d) = wcs["cd"]
    dx, dy = x - wcs["crpix"][0], y - wcs["crpix"][1]
    xi = math.radians(a * dx + b * dy)
    eta = math.radians(c * dx + d * dy)
    ra0, dec0 = math.radians(wcs["crval"][0]), math.radians(wcs["crval"][1])
    # Projection gnomonique inverse
    dec = math.asin((math.sin(dec0) + eta * math.cos(dec0)) / math.sqrt(1 + xi * xi + eta * eta))
    ra = ra0 + math.atan2(xi, math.cos(dec0) - eta * math.sin(dec0))
    return math.degrees(ra) % 360, math.degrees(dec)


def sky_to_pixel(wcs: dict, ra: float, dec: float) -> Optional[tuple]:
    """Pixel FITS (x, y) d'un point du ciel (degrés), ou None s'il est à plus de 90° du centre du calage."""
    ra0, dec0 = math.radians(wcs["crval"][0]), math.radians(wcs["crval"][1])
    ra, dec = math.radians(ra), math.radians(dec)
    cos_c = math.sin(dec0) * math.sin(dec) + math.cos(dec0) * math.cos(dec) * math.cos(ra - ra0)
    if cos_c <= 0:
        return None
    # Projection gnomonique
    xi = math.degrees(math.cos(dec) * math.sin(ra - ra0) / cos_c)
    eta = math.degrees((math.cos(dec0) * math.sin(dec) - math.sin(dec0) * math.cos(dec) * math.cos(ra - ra0)) / cos_c)
    (a, b), (c, d) = wcs["cd"]
    det = a * d - b * c
    dx = (d * xi - b * eta) / det
    dy = (-c * xi + a * eta) / det
    return wcs["crpix"][0] + dx, wcs["crpix"][1] + dy


def wcs_summary(wcs: dict) -> dict:
    """Ce que le calage dit de l'image, en clair : centre, échelle, champ, orientation."""
    (a, b), (c, d) = wcs["cd"]
    det = a * d - b * c
    ra, dec = pixel_to_sky(wcs, (wcs["width"] + 1) / 2, (wcs["height"] + 1) / 2)
    scale = math.sqrt(abs(det)) * 3600  # secondes d'arc par pixel
    # Direction du nord en pixels : CD⁻¹ · (0, 1) ; à l'écran, y descend (première ligne en haut)
    north_x, north_y = -b / det, a / det
    # 0° : nord en haut ; positif : nord penché vers la droite (sens des aiguilles d'une montre)
    rotation = math.degrees(math.atan2(north_x, -north_y))
    return {
        "ra": ra,
        "dec": dec,
        "scale": scale,
        "widthDeg": wcs["width"] * scale / 3600,
        "heightDeg": wcs["height"] * scale / 3600,
        "rotation": rotation,
        # Première ligne en haut : un ciel « normal » (est à gauche du nord) a un déterminant positif
        "mirrored": det < 0,
    }


def scaled_wcs(wcs: dict, width: int, height: int) -> dict:
    """Calage d'une image de même cadrage que le FITS, à une autre taille (simple redimensionnement)."""
    sx, sy = width / wcs["width"], height / wcs["height"]
    (a, b), (c, d) = wcs["cd"]
    return {
        "width": width,
        "height": height,
        "crval": list(wcs["crval"]),
        # Centres de pixels : x' − 0,5 = s · (x − 0,5)
        "crpix": [sx * (wcs["crpix"][0] - 0.5) + 0.5, sy * (wcs["crpix"][1] - 0.5) + 0.5],
        "cd": [[a / sx, b / sy], [c / sx, d / sy]],
    }


def same_framing(wcs: dict, width: int, height: int) -> bool:
    """L'image a-t-elle les proportions du FITS (même cadrage, seulement redimensionnée) ?"""
    sx, sy = width / wcs["width"], height / wcs["height"]
    # Un pixel d'arrondi est toujours admis, même sur une très petite image
    tolerance = max(ASPECT_TOLERANCE, 1 / min(width, height))
    return abs(sx - sy) / max(sx, sy) <= tolerance


def image_size(path: Path) -> tuple:
    """(largeur, hauteur) d'un JPEG ou d'un PNG, lus dans l'en-tête du fichier."""
    with open(path, "rb") as f:
        head = f.read(26)
        if head[:8] == b"\x89PNG\r\n\x1a\n":
            width, height = struct.unpack(">II", head[16:24])
            return width, height
        if head[:2] != b"\xff\xd8":
            raise ValueError("Seuls les JPEG et les PNG sont pris en charge.")
        f.seek(2)
        while True:
            marker = f.read(2)
            if len(marker) < 2 or marker[0] != 0xFF:
                raise ValueError("JPEG illisible.")
            # Remplissage : plusieurs 0xFF peuvent précéder un marqueur
            while marker[1] == 0xFF:
                marker = marker[1:] + f.read(1)
            code = marker[1]
            if code in (0xD8, 0x01) or 0xD0 <= code <= 0xD7:
                continue
            length = struct.unpack(">H", f.read(2))[0]
            # SOF0 à SOF15, sauf DHT (C4), JPG (C8) et DAC (CC) : ils portent la taille de l'image
            if 0xC0 <= code <= 0xCF and code not in (0xC4, 0xC8, 0xCC):
                height, width = struct.unpack(">xHH", f.read(5))
                return width, height
            f.seek(length - 2, 1)

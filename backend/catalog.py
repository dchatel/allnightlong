"""Catalogue OpenNGC (objets NGC, IC, Messier et compléments), embarqué tel quel dans data/openngc.

OpenNGC, de Mattia Verga : https://github.com/mattiaverga/OpenNGC, licence CC-BY-SA 4.0.
Les deux fichiers sont ceux du dépôt, sans retouche : le tri (doublons, objets inexistants, étoiles)
se fait ici, au premier chargement (≈ 0,1 s), et le catalogue reste ensuite en mémoire.
"""
import csv
import math
import re
from functools import lru_cache
from pathlib import Path
from typing import Optional

import wcs as wcslib

CATALOG_DIR = Path(__file__).parent / "data" / "openngc"
CATALOG_FILES = ("NGC.csv", "addendum.csv")
CATALOG_CREDIT = "OpenNGC (Mattia Verga, CC-BY-SA 4.0)"

# Lignes écartées : doublon d'un autre numéro, objet inexistant, étoile seule ou double, objet non identifié
SKIPPED_TYPES = {"Dup", "NonEx", "*", "**", "Other", "Nova"}

# Désignations gardées parmi les « Identifiers » : celles qu'un astronome amateur utilise.
# Les relevés (2MASX, SDSS, IRAS, MCG…) et les étoiles (HD, TYC…) n'apportent rien à une fiche cible.
KEPT_IDENTIFIERS = {"PGC", "UGC", "UGCA", "ESO", "LBN", "LDN", "C", "SH", "Mel", "Cr", "B", "vdB", "Abell", "PK", "HCG", "Arp"}

# Objets discrets masqués par défaut : plus faibles que cette magnitude et plus petits que cette taille
FAINT_MAGNITUDE = 14.0
SMALL_SIZE_ARCMIN = 1.0


def designation(raw: str) -> str:
    """« NGC0224 » → « NGC 224 », « ESO056-115 » → « ESO 56-115 », « SH 2-155 » → « Sh2-155 »."""
    raw = raw.strip()
    sh2 = re.match(r"^SH\s*2-0*(\d+)$", raw, re.IGNORECASE)
    if sh2:
        return f"Sh2-{sh2.group(1)}"
    match = re.match(r"^([A-Za-z]+)\s*0*(\d.*)$", raw)
    return f"{match.group(1)} {match.group(2)}" if match else raw


def _number(value: str) -> Optional[float]:
    try:
        return float(value)
    except ValueError:
        return None


def _sexagesimal(value: str, hours: bool) -> float:
    sign = -1 if value.strip().startswith("-") else 1
    parts = [abs(float(p)) for p in value.strip().lstrip("+-").split(":")]
    degrees = parts[0] + parts[1] / 60 + parts[2] / 3600
    return sign * degrees * (15 if hours else 1)


def _read_rows():
    for name in CATALOG_FILES:
        with open(CATALOG_DIR / name, encoding="utf-8", newline="") as f:
            yield from csv.DictReader(f, delimiter=";")


@lru_cache(maxsize=1)
def objects() -> tuple:
    """Objets du catalogue, prêts à l'emploi (coordonnées en degrés, désignations mises en forme)."""
    rows = list(_read_rows())
    # Un doublon (IC 11 = NGC 281) donne une désignation de plus à l'objet qu'il double
    aliases: dict = {}
    for row in rows:
        if row["Type"] == "Dup":
            for column, prefix in (("NGC", "NGC"), ("IC", "IC"), ("M", "M")):
                if row[column]:
                    aliases.setdefault(designation(prefix + row[column]), []).append(designation(row["Name"]))

    result = []
    for row in rows:
        if row["Type"] in SKIPPED_TYPES or not row["RA"] or not row["Dec"]:
            continue
        name = designation(row["Name"])
        messier = f"M {int(row['M'])}" if row["M"] else ""
        others = []
        if messier:
            others.append(name)
        for column in ("NGC", "IC"):
            for number in filter(None, row[column].split(",")):
                others.append(designation(column + number.strip()))
        for identifier in filter(None, row["Identifiers"].split(",")):
            identifier = identifier.strip()
            prefix = re.match(r"^[A-Za-z]+", identifier)
            if prefix and prefix.group(0) in KEPT_IDENTIFIERS:
                others.append(designation(identifier))
        others += aliases.get(name, [])
        primary = messier or name
        others = list(dict.fromkeys(o for o in others if o != primary))

        v_mag, b_mag = _number(row["V-Mag"]), _number(row["B-Mag"])
        major, minor = _number(row["MajAx"]), _number(row["MinAx"])
        result.append({
            "id": row["Name"],
            "name": primary,
            "designations": others,
            # « the Running Man Nebula » → « Running Man Nebula »
            "commonNames": [re.sub(r"^the ", "", n.strip()) for n in row["Common names"].split(",") if n.strip()],
            "type": row["Type"],
            "hubble": row["Hubble"],
            "constellation": row["Const"],
            "ra": _sexagesimal(row["RA"], hours=True),
            "dec": _sexagesimal(row["Dec"], hours=False),
            "majAx": major,
            "minAx": minor,
            "posAng": _number(row["PosAng"]),
            "magnitude": v_mag if v_mag is not None else b_mag,
            "magnitudeBand": "V" if v_mag is not None else ("B" if b_mag is not None else ""),
            "colorIndex": round(b_mag - v_mag, 2) if v_mag is not None and b_mag is not None else None,
            "surfBrightness": _number(row["SurfBr"]),
        })
    return tuple(result)


def name_keys(names) -> set:
    """Désignations comparables entre elles : « M 42 », « M42 », « m_42 » → « m42 »."""
    return {re.sub(r"[\s_\-.]", "", n.lower()) for n in names if n}


def is_faint(obj: dict) -> bool:
    faint = obj["magnitude"] is None or obj["magnitude"] > FAINT_MAGNITUDE
    small = obj["majAx"] is None or obj["majAx"] < SMALL_SIZE_ARCMIN
    return faint and small


def _inside(calibration: dict, ra: float, dec: float, radius_px: float) -> Optional[tuple]:
    """Position (x, y) dans l'image d'un objet qui la recouvre au moins en partie, sinon None."""
    pixel = wcslib.sky_to_pixel(calibration, ra, dec)
    if pixel is None:
        return None
    x, y = pixel
    width, height = calibration["width"], calibration["height"]
    if -radius_px <= x - 0.5 <= width + radius_px and -radius_px <= y - 0.5 <= height + radius_px:
        return x, y
    return None


def objects_in_field(calibration: dict) -> list:
    """Objets du catalogue présents sur une image calée, les plus visibles d'abord."""
    scale = wcslib.wcs_summary(calibration)["scale"]  # secondes d'arc par pixel
    width, height = calibration["width"], calibration["height"]
    center = wcslib.pixel_to_sky(calibration, (width + 1) / 2, (height + 1) / 2)
    # Tri grossier par distance au centre avant de projeter : la demi-diagonale du champ, plus 2° de marge
    reach = math.hypot(width, height) / 2 * scale / 3600 + 2.0

    found = []
    for obj in objects():
        if angular_distance(center, (obj["ra"], obj["dec"])) > reach + (obj["majAx"] or 0) / 120:
            continue
        radius_px = (obj["majAx"] or 0) * 60 / 2 / scale
        position = _inside(calibration, obj["ra"], obj["dec"], radius_px)
        if position is None:
            continue
        x, y = position
        found.append({
            **obj,
            "x": round(x, 1),
            "y": round(y, 1),
            "centerInside": 0.5 <= x <= width + 0.5 and 0.5 <= y <= height + 0.5,
            "faint": is_faint(obj),
        })
    found.sort(key=lambda o: (o["faint"], o["magnitude"] if o["magnitude"] is not None else 99, -(o["majAx"] or 0)))
    return found


def angular_distance(a: tuple, b: tuple) -> float:
    ra1, dec1, ra2, dec2 = map(math.radians, (*a, *b))
    cos = math.sin(dec1) * math.sin(dec2) + math.cos(dec1) * math.cos(dec2) * math.cos(ra1 - ra2)
    return math.degrees(math.acos(max(-1.0, min(1.0, cos))))


def parse_coordinate(text: str, hours: bool) -> Optional[float]:
    """Coordonnée d'une fiche cible, en degrés : « 05h 35m 17s », « 05:35:17 », « -05° 23' 28" ».

    Même lecture que parseSexagesimal (astro.ts) : l'ascension droite est toujours en heures, et on ne lit
    que ce qui précède un éventuel « / ».
    """
    text = (text or "").split("/")[0].replace(",", ".").strip()
    values = [float(n) for n in re.findall(r"\d+(?:\.\d+)?", text)[:3]]
    if not values:
        return None
    values += [0.0] * (3 - len(values))
    value = values[0] + values[1] / 60 + values[2] / 3600
    if hours:
        value *= 15
    return -value if text.startswith("-") else value


def targets_in_field(calibration: dict, targets: list) -> list:
    """Cibles de l'utilisateur présentes sur l'image : [{id, x, y}], d'après leurs coordonnées."""
    found = []
    for target in targets:
        ra = parse_coordinate(target.get("ra", ""), hours=True)
        dec = parse_coordinate(target.get("dec", ""), hours=False)
        if ra is None or dec is None:
            continue
        position = _inside(calibration, ra, dec, 0)
        if position:
            found.append({"id": target["id"], "x": round(position[0], 1), "y": round(position[1], 1)})
    return found


@lru_cache(maxsize=1)
def _search_index() -> tuple:
    """Pour chaque objet : ses désignations comparables (la principale d'abord) et ses noms usuels en minuscules."""
    return tuple(
        (obj, [(key, i == 0) for i, name in enumerate([obj["name"], *obj["designations"]]) for key in name_keys([name])],
         [n.lower() for n in obj["commonNames"]])
        for obj in objects()
    )


def search(query: str, limit: int = 12) -> list:
    """Objets dont une désignation commence par la saisie (« m4 », « NGC 70 », « sh2-155 »),
    puis ceux dont le nom usuel (anglais) la contient. Le plus proche d'abord."""
    key = next(iter(name_keys([query.strip()])), "")
    text = query.strip().lower()
    if not key:
        return []
    found = []
    for obj, keys, common in _search_index():
        best = None
        for candidate, primary in keys:
            if candidate.startswith(key):
                # Exact, puis la plus courte (M 4 avant M 40), la principale avant les autres
                rank = (0 if candidate == key else 1, len(candidate), 0 if primary else 1)
                best = rank if best is None or rank < best else best
        if best is None and len(text) >= 3 and any(text in n for n in common):
            best = (2, 0, 0)
        if best is not None:
            magnitude = obj["magnitude"] if obj["magnitude"] is not None else 99.0
            found.append((best, magnitude, obj["name"], obj))
    found.sort(key=lambda item: item[:3])
    return [dict(item[3]) for item in found[:limit]]

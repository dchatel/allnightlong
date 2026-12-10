"""Alignement d'une image retraitée sur son FITS d'origine, par ses étoiles (numpy et Pillow seulement).

Une image passée par Siril, Stacking Wizard ou Photoshop est souvent recadrée, tournée, redimensionnée,
parfois retournée en miroir : le calage du FITS ne vaut plus tel quel. On retrouve la transformation
qui envoie un pixel du FITS sur un pixel de l'image, puis on en déduit le calage de l'image.

1. Les deux images sont lues en niveaux de gris, réduites à environ ALIGN_SIZE pixels (rapide, et le
   bruit est lissé) ; les étoiles y sont repérées (maxima locaux nets au-dessus du fond).
2. Appariement par triangles d'étoiles (méthode d'astroalign) : les rapports des côtés d'un triangle ne
   changent ni par rotation, ni par changement d'échelle, ni par miroir.
3. RANSAC : chaque paire de triangles propose une transformation ; on garde celle que le plus
   d'étoiles confirment, puis on l'affine par moindres carrés sur ces étoiles.

Pixels : à partir de 0, origine en haut à gauche, première ligne du FITS en haut (voir wcs.py).
"""
from itertools import combinations
from pathlib import Path

import numpy as np
from PIL import Image

import fits

# Plus grand côté des images réduites pour l'alignement
ALIGN_SIZE = 1200
# Étoiles gardées par image (les plus brillantes), et voisines prises pour former les triangles
MAX_STARS = 100
NEIGHBOURS = 5
# Écart toléré (pixels de l'image réduite) pour qu'une étoile confirme une transformation
INLIER_TOLERANCE = 2.5
# Étoiles qui doivent confirmer l'alignement pour qu'il soit retenu
MIN_INLIERS = 10
# Part des étoiles du FITS tombant dans l'image qui doivent y être retrouvées
MIN_INLIER_FRACTION = 0.3
# Écart d'échelle toléré entre les deux axes (rapport des valeurs singulières)
MAX_ANISOTROPY = 1.03

Image.MAX_IMAGE_PIXELS = None  # les empilements du Seestar dépassent la limite « anti-bombe » de Pillow


class AlignmentError(ValueError):
    pass


# ---------- Lecture et réduction ----------

def read_fits_gray(path: Path) -> np.ndarray:
    """Données du FITS (1 ou 3 plans) en niveaux de gris, flottants, forme (hauteur, largeur)."""
    header = fits.fits_header(path)
    width, height = int(header["NAXIS1"]), int(header["NAXIS2"])
    planes = int(header.get("NAXIS3", 1)) if int(header["NAXIS"]) == 3 else 1
    dtypes = {8: ">u1", 16: ">i2", 32: ">i4", -32: ">f4", -64: ">f8"}
    bitpix = int(header["BITPIX"])
    if bitpix not in dtypes:
        raise AlignmentError(f"Format de FITS non pris en charge (BITPIX {bitpix}).")
    with open(path, "rb") as f:
        # L'en-tête occupe un nombre entier de blocs de 2880 octets, jusqu'au bloc qui contient END
        while True:
            block = f.read(2880)
            if len(block) < 2880:
                raise AlignmentError("FITS tronqué.")
            if any(block[i:i + 8] == b"END     " for i in range(0, 2880, 80)):
                break
        count = width * height * planes
        data = np.fromfile(f, dtype=dtypes[bitpix], count=count)
    if data.size < count:
        raise AlignmentError("FITS tronqué.")
    data = data.reshape(planes, height, width).astype(np.float32)
    # BZERO / BSCALE n'ont pas d'effet sur la position des étoiles : inutile de les appliquer
    return data.mean(axis=0)


def block_reduce(gray: np.ndarray, factor: int) -> np.ndarray:
    """Réduction par moyenne de blocs factor × factor (les bords incomplets sont laissés)."""
    if factor <= 1:
        return gray
    h, w = (gray.shape[0] // factor) * factor, (gray.shape[1] // factor) * factor
    return gray[:h, :w].reshape(h // factor, factor, w // factor, factor).mean(axis=(1, 3))


def load_fits(path: Path):
    """FITS réduit pour l'alignement, et facteurs (x, y) pour revenir aux pixels du FITS."""
    gray = read_fits_gray(path)
    factor = max(1, int(np.ceil(max(gray.shape) / ALIGN_SIZE)))
    return block_reduce(gray, factor), (factor, factor), (gray.shape[1], gray.shape[0])


def load_image(path: Path):
    """Image (JPEG, PNG, TIFF…) réduite pour l'alignement, en niveaux de gris, et facteurs (x, y)."""
    try:
        image = Image.open(path)
    except (OSError, ValueError) as err:
        raise AlignmentError(f"Image illisible : {err}")
    with image:
        width, height = image.size
        # JPEG : décodage directement à 1/2, 1/4 ou 1/8, bien plus rapide
        image.draft("L", (max(1, width * ALIGN_SIZE // max(width, height)), max(1, height * ALIGN_SIZE // max(width, height))))
        if image.mode.startswith("I;16") or image.mode in ("I", "F"):
            gray = np.asarray(image, dtype=np.float32)
        else:
            gray = np.asarray(image.convert("L"), dtype=np.float32)
    factor = max(1, int(np.ceil(max(gray.shape) / ALIGN_SIZE)))
    gray = block_reduce(gray, factor)
    return gray, (width / gray.shape[1], height / gray.shape[0]), (width, height)


# ---------- Étoiles ----------

def _window_max(a: np.ndarray, radius: int) -> np.ndarray:
    """Maximum sur une fenêtre carrée (2 radius + 1), bords compris."""
    padded = np.pad(a, radius, mode="edge")
    out = a.copy()
    size = 2 * radius + 1
    for dy in range(size):
        for dx in range(size):
            np.maximum(out, padded[dy:dy + a.shape[0], dx:dx + a.shape[1]], out=out)
    return out


def _background(a: np.ndarray, tile: int = 32) -> np.ndarray:
    """Fond lentement variable (ciel, nébuleuse) : médiane par tuiles, agrandie au plus proche."""
    th, tw = max(1, a.shape[0] // tile), max(1, a.shape[1] // tile)
    h, w = th * tile, tw * tile
    if h == 0 or w == 0:
        return np.full_like(a, np.median(a))
    medians = np.median(a[:h, :w].reshape(th, tile, tw, tile).transpose(0, 2, 1, 3).reshape(th, tw, -1), axis=2)
    ys = np.minimum(np.arange(a.shape[0]) // tile, th - 1)
    xs = np.minimum(np.arange(a.shape[1]) // tile, tw - 1)
    return medians[ys][:, xs]


def detect_stars(gray: np.ndarray, max_stars: int = MAX_STARS) -> np.ndarray:
    """Positions (x, y) des étoiles les plus brillantes, au dixième de pixel, de la plus brillante à la moins."""
    residual = gray - _background(gray)
    noise = 1.4826 * np.median(np.abs(residual - np.median(residual))) or 1.0
    peaks = (residual == _window_max(residual, 2)) & (residual > 5 * noise)
    border = 3
    peaks[:border], peaks[-border:], peaks[:, :border], peaks[:, -border:] = False, False, False, False
    ys, xs = np.nonzero(peaks)
    if len(xs) == 0:
        return np.empty((0, 2))

    # Flux et centre de gravité sur 3 × 3
    offsets = np.array([-1, 0, 1])
    patch = residual[ys[:, None, None] + offsets[None, :, None], xs[:, None, None] + offsets[None, None, :]]
    patch = np.clip(patch, 0, None)
    flux = patch.sum(axis=(1, 2))
    keep = flux > 0
    cx = xs[keep] + (patch[keep].sum(axis=1) * offsets).sum(axis=1) / flux[keep]
    cy = ys[keep] + (patch[keep].sum(axis=2) * offsets).sum(axis=1) / flux[keep]
    order = np.argsort(-flux[keep])

    # Une étoile saturée donne un plateau : plusieurs maxima collés, on n'en garde qu'un
    stars = []
    for i in order:
        p = (cx[i], cy[i])
        if all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 > 16 for q in stars):
            stars.append(p)
            if len(stars) == max_stars:
                break
    return np.array(stars)


# ---------- Triangles ----------

def triangles(stars: np.ndarray):
    """Triangles formés par chaque étoile et ses voisines : sommets (ordonnés) et invariants."""
    count = len(stars)
    if count < 3:
        return np.empty((0, 3), dtype=int), np.empty((0, 2))
    distances = np.linalg.norm(stars[:, None] - stars[None], axis=2)
    seen = set()
    for i in range(count):
        group = np.argsort(distances[i])[:NEIGHBOURS]
        for trio in combinations(sorted(group), 3):
            seen.add(trio)
    vertices, invariants = [], []
    for a, b, c in seen:
        # Côté opposé à chaque sommet ; les sommets sont rangés par longueur de leur côté opposé
        sides = np.array([distances[b, c], distances[a, c], distances[a, b]])
        order = np.argsort(sides)
        short, middle, long_ = sides[order]
        if short < 1e-6:
            continue
        vertices.append(np.array([a, b, c])[order])
        invariants.append((long_ / middle, middle / short))
    return np.array(vertices, dtype=int), np.array(invariants)


def fit_affine(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """Transformation affine 2 × 3 (moindres carrés) qui envoie src sur dst."""
    a = np.hstack([src, np.ones((len(src), 1))])
    solution, *_ = np.linalg.lstsq(a, dst, rcond=None)
    return solution.T


def apply(matrix: np.ndarray, points: np.ndarray) -> np.ndarray:
    return points @ matrix[:, :2].T + matrix[:, 2]


def _is_similarity(matrix: np.ndarray) -> bool:
    """Rotation, échelle à peu près égale sur les deux axes, miroir éventuel : pas de cisaillement."""
    singular = np.linalg.svd(matrix[:, :2], compute_uv=False)
    return singular[1] > 0 and singular[0] / singular[1] < 1.15


def _inliers(matrix: np.ndarray, src: np.ndarray, dst: np.ndarray, tolerance: float):
    """Paires (i source, j cible) dont l'étoile transformée tombe sur une étoile de la cible."""
    projected = apply(matrix, src)
    distances = np.linalg.norm(projected[:, None] - dst[None], axis=2)
    nearest = distances.argmin(axis=1)
    close = distances[np.arange(len(src)), nearest] < tolerance
    pairs = [(i, j) for i, j in zip(np.nonzero(close)[0], nearest[close])]
    # Une étoile cible ne sert qu'une fois
    used, unique = set(), []
    for i, j in pairs:
        if j not in used:
            used.add(j)
            unique.append((i, j))
    return unique


def match(src: np.ndarray, dst: np.ndarray, dst_shape: tuple):
    """Meilleure transformation src → dst (pixels réduits), et les paires d'étoiles qui la confirment.

    dst_shape : (hauteur, largeur) de l'image réduite, pour savoir quelles étoiles du FITS y tombent.
    """
    src_vertices, src_invariants = triangles(src)
    dst_vertices, dst_invariants = triangles(dst)
    if len(src_vertices) == 0 or len(dst_vertices) == 0:
        raise AlignmentError("Trop peu d'étoiles pour aligner les images.")

    gaps = np.linalg.norm(src_invariants[:, None] - dst_invariants[None], axis=2)
    nearest = gaps.argmin(axis=1)
    candidates = np.nonzero(gaps[np.arange(len(src_invariants)), nearest] < 0.03)[0]

    best, best_pairs = None, []
    for s in candidates:
        matrix = fit_affine(src[src_vertices[s]], dst[dst_vertices[nearest[s]]])
        if not _is_similarity(matrix):
            continue
        pairs = _inliers(matrix, src, dst, INLIER_TOLERANCE)
        if len(pairs) > len(best_pairs):
            best, best_pairs = matrix, pairs
    if best is None or len(best_pairs) < MIN_INLIERS:
        raise AlignmentError(
            f"Les étoiles des deux images ne correspondent pas ({len(best_pairs)} en commun). "
            "L'image vient-elle bien de ce FITS ? Une image sans étoiles (StarNet) ne peut pas être alignée."
        )
    # Affinage : moindres carrés sur les étoiles qui confirment, deux passes
    for _ in range(2):
        i, j = np.array(best_pairs).T
        best = fit_affine(src[i], dst[j])
        best_pairs = _inliers(best, src, dst, INLIER_TOLERANCE)

    # Garde-fous contre un appariement de hasard (texture, bruit, autre champ) :
    # - une vraie image garde la même échelle sur les deux axes (un simple redimensionnement) ;
    # - parmi les étoiles du FITS qui tombent dans l'image (ou celles de l'image, si elle en montre moins),
    #   une bonne part est retrouvée
    #   (près de la moitié ou plus en vrai, moins d'une sur cinq par hasard).
    singular = np.linalg.svd(best[:, :2], compute_uv=False)
    projected = apply(best, src)
    height, width = dst_shape
    inside = int(((projected[:, 0] >= 3) & (projected[:, 0] < width - 3)
                  & (projected[:, 1] >= 3) & (projected[:, 1] < height - 3)).sum())
    if singular[0] / singular[1] > MAX_ANISOTROPY or len(best_pairs) < MIN_INLIER_FRACTION * min(inside, len(dst)):
        raise AlignmentError(
            "Les étoiles des deux images ne correspondent pas. L'image vient-elle bien de ce FITS ? "
            "Une image sans étoiles (StarNet) ne peut pas être alignée."
        )
    return best, best_pairs


# ---------- Résultat ----------

def to_full(points: np.ndarray, factors) -> np.ndarray:
    """Pixels de l'image réduite → pixels de l'image entière (centres de pixels)."""
    return (points + 0.5) * np.array(factors) - 0.5


def align(fits_path: Path, image_path: Path) -> dict:
    """Transformation (2 × 3) des pixels du FITS vers ceux de l'image, et sa qualité."""
    fits_gray, fits_factors, fits_size = load_fits(fits_path)
    image_gray, image_factors, image_size = load_image(image_path)
    src_small, dst_small = detect_stars(fits_gray), detect_stars(image_gray)
    if min(len(src_small), len(dst_small)) < MIN_INLIERS:
        raise AlignmentError(
            "Trop peu d'étoiles repérées dans " + ("le FITS." if len(src_small) < MIN_INLIERS else "l'image.")
            + " Une image sans étoiles (StarNet) ne peut pas être alignée."
        )
    _, pairs = match(src_small, dst_small, image_gray.shape)
    i, j = np.array(pairs).T
    src, dst = to_full(src_small[i], fits_factors), to_full(dst_small[j], image_factors)
    matrix = fit_affine(src, dst)
    residual = np.linalg.norm(apply(matrix, src) - dst, axis=1)
    return {
        "matrix": matrix,
        "stars": len(pairs),
        "rms": float(np.sqrt(np.mean(residual ** 2))),  # pixels de l'image
        "fitsSize": fits_size,
        "imageSize": image_size,
    }


def aligned_wcs(calibration: dict, matrix: np.ndarray, width: int, height: int) -> dict:
    """Calage de l'image, déduit de celui du FITS et de la transformation FITS → image (pixels à partir de 0).

    Image : p' = M p + t. En pixels FITS à partir de 1 (P = p + 1) : CRPIX' = M (CRPIX − 1) + t + 1 et
    CD' = CD · M⁻¹ (la distorsion SIP, déjà ignorée, ne suit pas).
    """
    linear, shift = matrix[:, :2], matrix[:, 2]
    crpix = linear @ (np.array(calibration["crpix"]) - 1) + shift + 1
    cd = np.array(calibration["cd"]) @ np.linalg.inv(linear)
    return {
        "width": int(width),
        "height": int(height),
        "crval": list(calibration["crval"]),
        "crpix": [float(crpix[0]), float(crpix[1])],
        "cd": cd.tolist(),
    }

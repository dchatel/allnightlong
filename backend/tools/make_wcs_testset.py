"""Jeu de test du calage : des JPG tirés d'un FITS empilé du Seestar, avec diverses transformations.

Outil de développement, hors de l'app (numpy et OpenCV ne sont pas des dépendances du backend) :

    uv run --with numpy --with opencv-python-headless python tools/make_wcs_testset.py <FITS> <dossier>

Écrit dans <dossier> :
- des images (JPG, un PNG) : la même image que le FITS, réduite, recadrée, tournée, en miroir… ;
- expected.json : pour chaque image, la transformation affine (2 × 3) qui envoie un pixel du FITS sur
  un pixel de l'image, et si le calage « même géométrie » doit l'accepter.

Convention des pixels : (x, y) à partir de 0, origine en haut à gauche, la première ligne du FITS en haut
(c'est ainsi que le Seestar les range : affichées dans ce sens, le nord est en haut et l'est à gauche).
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import fits  # noqa: E402


def read_fits_rgb(path: Path) -> np.ndarray:
    """Données du FITS (BITPIX 16, 1 ou 3 plans), en flottants, forme (hauteur, largeur, plans)."""
    header = fits.fits_header(path)
    width, height = int(header["NAXIS1"]), int(header["NAXIS2"])
    planes = int(header.get("NAXIS3", 1)) if int(header["NAXIS"]) == 3 else 1
    if int(header["BITPIX"]) != 16:
        raise ValueError(f"BITPIX {header['BITPIX']} non prévu")
    with open(path, "rb") as f:
        # L'en-tête occupe un nombre entier de blocs de 2880 octets ; il finit au bloc qui contient END
        offset = 0
        while True:
            block = f.read(2880)
            offset += 2880
            if any(block[i:i + 8] == b"END     " for i in range(0, 2880, 80)):
                break
        data = np.frombuffer(f.read(width * height * planes * 2), dtype=">i2")
    data = data.astype(np.float32) * float(header.get("BSCALE", 1)) + float(header.get("BZERO", 0))
    return data.reshape(planes, height, width).transpose(1, 2, 0)


def stretch(rgb: np.ndarray) -> np.ndarray:
    """Étirement asinh lié (même courbe pour les trois couleurs), vers 8 bits."""
    background = np.percentile(rgb, 25)
    top = np.percentile(rgb, 99.95)
    x = np.clip((rgb - background) / (top - background), 0, 1)
    y = np.arcsinh(x * 60) / np.arcsinh(60)
    return (y * 255).astype(np.uint8)


def affine(matrix: np.ndarray, then: np.ndarray) -> np.ndarray:
    """Composition de deux transformations affines 2 × 3 : d'abord `matrix`, puis `then`."""
    a = np.vstack([matrix, [0, 0, 1]])
    b = np.vstack([then, [0, 0, 1]])
    return (b @ a)[:2]


def main():
    fits_path, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    image = stretch(read_fits_rgb(fits_path))
    bgr = cv2.cvtColor(image, cv2.COLOR_RGB2BGR)
    height, width = bgr.shape[:2]
    identity = np.array([[1, 0, 0], [0, 1, 0]], dtype=np.float64)
    cases = []

    def write(name: str, img: np.ndarray, matrix: np.ndarray, same_geometry: bool, note: str):
        cv2.imwrite(str(out_dir / name), img, [cv2.IMWRITE_JPEG_QUALITY, 92] if name.endswith(".jpg") else [])
        cases.append({
            "file": name,
            "width": img.shape[1],
            "height": img.shape[0],
            "fitsToImage": matrix.tolist(),
            "mirrored": bool(np.linalg.det(matrix[:, :2]) < 0),
            "sameGeometry": same_geometry,
            "note": note,
        })

    def scaled(factor_x: float, factor_y: float) -> np.ndarray:
        # Centres de pixels : (x + 0,5) × facteur − 0,5
        return np.array([[factor_x, 0, (factor_x - 1) / 2], [0, factor_y, (factor_y - 1) / 2]])

    write("00_identique.jpg", bgr, identity, True, "Même taille que le FITS")
    write("01_identique.png", bgr, identity, True, "Même taille, en PNG")

    half = cv2.resize(bgr, (width // 2, height // 2), interpolation=cv2.INTER_AREA)
    write("02_reduit_50.jpg", half, scaled(0.5, 0.5), True, "Réduit de moitié (taille native du capteur)")

    w = 1000
    h = round(height * w / width)
    small = cv2.resize(bgr, (w, h), interpolation=cv2.INTER_AREA)
    write("03_reduit_1000px.jpg", small, scaled(w / width, h / height), True, "Réduit à 1000 px de large")

    x0, y0, x1, y1 = 300, 700, width - 250, height - 900
    write("04_recadre.jpg", bgr[y0:y1, x0:x1], np.array([[1, 0, -x0], [0, 1, -y0]], dtype=np.float64), False,
          "Recadré (bords retirés)")

    rot90 = cv2.rotate(bgr, cv2.ROTATE_90_CLOCKWISE)
    write("05_rotation_90.jpg", rot90, np.array([[0, -1, height - 1], [1, 0, 0]], dtype=np.float64), False,
          "Tourné d'un quart de tour (paysage)")

    mirror = cv2.flip(bgr, 1)
    write("06_miroir.jpg", mirror, np.array([[-1, 0, width - 1], [0, 1, 0]], dtype=np.float64), False,
          "Retourné gauche-droite")

    angle = 17.0
    rot = cv2.getRotationMatrix2D(((width - 1) / 2, (height - 1) / 2), angle, 1.0)
    rotated = cv2.warpAffine(bgr, rot, (width, height), flags=cv2.INTER_LINEAR)
    write("07_rotation_17.jpg", rotated, rot, False, "Tourné de 17°, bords noirs")

    # Ce que donne un traitement typique : rotation, recadrage pour retirer les bords, réduction
    cx0, cy0, cx1, cy1 = 520, 900, width - 520, height - 900
    crop = np.array([[1, 0, -cx0], [0, 1, -cy0]], dtype=np.float64)
    factor = 0.6
    cw, ch = cx1 - cx0, cy1 - cy0
    final_w, final_h = round(cw * factor), round(ch * factor)
    combined = cv2.resize(rotated[cy0:cy1, cx0:cx1], (final_w, final_h), interpolation=cv2.INTER_AREA)
    matrix = affine(affine(rot, crop), scaled(final_w / cw, final_h / ch))
    write("08_rotation_recadrage_reduction.jpg", combined, matrix, False, "Tourné de 17°, recadré, réduit à 60 %")

    # La même, « traitée » : étirement fort, fond relevé, lissage, saturation, JPEG très compressé
    look = np.clip((combined.astype(np.float32) / 255) ** 0.45 * 1.4 - 0.15, 0, 1)
    look = cv2.GaussianBlur(look, (0, 0), 1.6)
    hsv = cv2.cvtColor((look * 255).astype(np.uint8), cv2.COLOR_BGR2HSV)
    hsv[..., 1] = np.clip(hsv[..., 1].astype(np.float32) * 1.8, 0, 255).astype(np.uint8)
    cv2.imwrite(str(out_dir / "09_traitee.jpg"), cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR), [cv2.IMWRITE_JPEG_QUALITY, 55])
    cases.append({**cases[-1], "file": "09_traitee.jpg", "note": "Comme 08, avec un traitement marqué (étirement, lissage, saturation)"})

    (out_dir / "expected.json").write_text(json.dumps({
        "fits": str(fits_path),
        "fitsWidth": width,
        "fitsHeight": height,
        "convention": "pixels à partir de 0, origine en haut à gauche, première ligne du FITS en haut",
        "cases": cases,
    }, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"{len(cases)} images écrites dans {out_dir}")


if __name__ == "__main__":
    main()

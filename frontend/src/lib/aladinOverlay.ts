import type { ImageWcs } from '$lib/state.svelte';

// Formats qu'Aladin sait décoder (il passe par une balise <img> et un canvas)
const OVERLAY_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];

export function canOverlay(path: string) {
	return OVERLAY_EXTENSIONS.includes(path.split('.').pop()?.toLowerCase() ?? '');
}

// En-tête FITS attendu par Aladin pour une image JPEG / PNG calée.
// Nos calages comptent les lignes depuis le haut de l'image (sens du Seestar, voir backend/wcs.py) ;
// Aladin, comme le FITS, les compte depuis le bas : on retourne l'axe vertical.
export function aladinWcsHeader(wcs: ImageWcs) {
	return {
		NAXIS: 2,
		NAXIS1: wcs.width,
		NAXIS2: wcs.height,
		CTYPE1: 'RA---TAN',
		CTYPE2: 'DEC--TAN',
		RADESYS: 'ICRS',
		EQUINOX: 2000,
		CRVAL1: wcs.crval[0],
		CRVAL2: wcs.crval[1],
		CRPIX1: wcs.crpix[0],
		CRPIX2: wcs.height + 1 - wcs.crpix[1],
		CD1_1: wcs.cd[0][0],
		CD1_2: -wcs.cd[0][1],
		CD2_1: wcs.cd[1][0],
		CD2_2: -wcs.cd[1][1]
	};
}

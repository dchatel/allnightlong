// Calage d'une image (projection gnomonique, comme backend/wcs.py) : pixel ↔ ciel, orientation, grille.
//
// Pixels « FITS » : à partir de 1, centre du premier pixel en (1, 1), première ligne en haut (convention de
// l'app). Un point continu u de l'image (0 = bord gauche du premier pixel) est le pixel FITS u + 0,5.
import type { ImageWcs } from '$lib/state.svelte';

const RAD = Math.PI / 180;

export function pixelToSky(wcs: ImageWcs, x: number, y: number): { ra: number; dec: number } {
	const [[a, b], [c, d]] = wcs.cd;
	const dx = x - wcs.crpix[0], dy = y - wcs.crpix[1];
	const xi = (a * dx + b * dy) * RAD;
	const eta = (c * dx + d * dy) * RAD;
	const ra0 = wcs.crval[0] * RAD, dec0 = wcs.crval[1] * RAD;
	const dec = Math.asin((Math.sin(dec0) + eta * Math.cos(dec0)) / Math.sqrt(1 + xi * xi + eta * eta));
	const ra = ra0 + Math.atan2(xi, Math.cos(dec0) - eta * Math.sin(dec0));
	return { ra: (((ra / RAD) % 360) + 360) % 360, dec: dec / RAD };
}

// null : point à plus de 90° du centre du calage
export function skyToPixel(wcs: ImageWcs, ra: number, dec: number): { x: number; y: number } | null {
	const ra0 = wcs.crval[0] * RAD, dec0 = wcs.crval[1] * RAD;
	const r = ra * RAD, de = dec * RAD;
	const cosC = Math.sin(dec0) * Math.sin(de) + Math.cos(dec0) * Math.cos(de) * Math.cos(r - ra0);
	if (cosC <= 0) return null;
	const xi = (Math.cos(de) * Math.sin(r - ra0)) / cosC / RAD;
	const eta = ((Math.cos(dec0) * Math.sin(de) - Math.sin(dec0) * Math.cos(de) * Math.cos(r - ra0)) / cosC) / RAD;
	const [[a, b], [c, d]] = wcs.cd;
	const det = a * d - b * c;
	return { x: wcs.crpix[0] + (d * xi - b * eta) / det, y: wcs.crpix[1] + (-c * xi + a * eta) / det };
}

// Secondes d'arc par pixel du calage
export function arcsecPerPixel(wcs: ImageWcs) {
	const [[a, b], [c, d]] = wcs.cd;
	return Math.sqrt(Math.abs(a * d - b * c)) * 3600;
}

// Déplacement en pixels pour 1′ d'arc vers le nord et vers l'est, au pixel (x, y)
export function skyAxes(wcs: ImageWcs, x: number, y: number) {
	const here = pixelToSky(wcs, x, y);
	const step = 1 / 60;
	const north = skyToPixel(wcs, here.ra, Math.min(89.999, here.dec + step));
	const east = skyToPixel(wcs, here.ra + step / Math.max(0.01, Math.cos(here.dec * RAD)), here.dec);
	return {
		north: north ? { x: north.x - x, y: north.y - y } : { x: 0, y: -1 },
		east: east ? { x: east.x - x, y: east.y - y } : { x: -1, y: 0 }
	};
}

// --- Grille de coordonnées ---
// Pas « ronds » : en secondes d'angle pour la déclinaison, en secondes de temps pour l'AD
const DEC_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 36000];
const RA_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];

export interface GridLine {
	kind: 'ra' | 'dec';
	value: number; // degrés
	points: { x: number; y: number }[][]; // morceaux de courbe en pixels FITS
}

/**
 * Lignes d'AD et de Dec qui traversent la partie [x0, x1] × [y0, y1] de l'image (pixels FITS), avec
 * environ `lines` lignes de chaque sorte.
 */
export function gridLines(wcs: ImageWcs, x0: number, y0: number, x1: number, y1: number, lines = 5): GridLine[] {
	// Étendue du ciel visible, par un échantillonnage de la zone
	const samples: { ra: number; dec: number }[] = [];
	const n = 8;
	for (let i = 0; i <= n; i++)
		for (let j = 0; j <= n; j++) samples.push(pixelToSky(wcs, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * j) / n));
	const decs = samples.map(p => p.dec);
	let decMin = Math.min(...decs), decMax = Math.max(...decs);
	// AD autour de celle du centre, pour franchir 0h sans saut
	const center = pixelToSky(wcs, (x0 + x1) / 2, (y0 + y1) / 2);
	const offsets = samples.map(p => ((p.ra - center.ra + 540) % 360) - 180);
	let raMin = center.ra + Math.min(...offsets), raMax = center.ra + Math.max(...offsets);
	// Un pôle dans la zone : toutes les AD
	const pole = [90, -90].find(d => {
		const p = skyToPixel(wcs, 0, d);
		return p && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
	});
	if (pole !== undefined) {
		raMin = 0;
		raMax = 360;
		if (pole > 0) decMax = 90;
		else decMin = -90;
	}

	const decSpan = (decMax - decMin) * 3600;
	const decStep = (DEC_STEPS.find(s => decSpan / s <= lines) ?? 36000) / 3600;
	const cosDec = Math.max(0.05, Math.cos(center.dec * RAD));
	const raSpan = ((raMax - raMin) / 15) * 3600; // secondes de temps
	// Les lignes d'AD se resserrent avec la déclinaison : le pas tient compte de la largeur réelle sur le ciel
	const raStep = ((RA_STEPS.find(s => (raSpan * cosDec) / s <= lines) ?? 14400) / 3600) * 15;

	const result: GridLine[] = [];
	const trace = (kind: 'ra' | 'dec', value: number, from: number, to: number) => {
		const pieces: { x: number; y: number }[][] = [];
		let current: { x: number; y: number }[] = [];
		const count = 60;
		for (let i = 0; i <= count; i++) {
			const t = from + ((to - from) * i) / count;
			const p = kind === 'ra' ? skyToPixel(wcs, value, t) : skyToPixel(wcs, t, value);
			if (p) current.push(p);
			else if (current.length) {
				pieces.push(current);
				current = [];
			}
		}
		if (current.length > 1) pieces.push(current);
		if (pieces.length) result.push({ kind, value, points: pieces });
	};
	const margin = 0.5;
	const decFrom = Math.max(-90, decMin - decStep * margin), decTo = Math.min(90, decMax + decStep * margin);
	for (let ra = Math.ceil(raMin / raStep) * raStep; ra <= raMax && result.length < 200; ra += raStep)
		trace('ra', ((ra % 360) + 360) % 360, decFrom, decTo);
	for (let dec = Math.ceil(decMin / decStep) * decStep; dec <= decMax && result.length < 400; dec += decStep)
		trace('dec', dec, raMin - raStep * margin, raMax + raStep * margin);
	return result;
}

// Étiquettes de la grille : « 5h 35m », « 5h 35m 30s », « −5° 20′ », « −5° 20′ 30″ »
export function gridLabel(kind: 'ra' | 'dec', value: number) {
	if (kind === 'ra') {
		let total = Math.round((value / 15) * 3600);
		total = ((total % 86400) + 86400) % 86400;
		const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
		return s ? `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s` : m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
	}
	const total = Math.round(Math.abs(value) * 3600);
	const d = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
	const sign = value < 0 ? '−' : '+';
	return s ? `${sign}${d}° ${String(m).padStart(2, '0')}′ ${String(s).padStart(2, '0')}″` : m ? `${sign}${d}° ${String(m).padStart(2, '0')}′` : `${sign}${d}°`;
}

// Barre d'échelle : la plus longue longueur « ronde » qui tient dans maxPx pixels de l'écran
const SCALE_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000];
export function scaleBar(arcsecPerScreenPx: number, maxPx = 140) {
	const fit = SCALE_STEPS.filter(s => s / arcsecPerScreenPx <= maxPx);
	const arcsec = fit.length ? fit[fit.length - 1] : SCALE_STEPS[0];
	const label = arcsec >= 3600 ? `${arcsec / 3600}°` : arcsec >= 60 ? `${arcsec / 60}′` : `${arcsec}″`;
	return { px: arcsec / arcsecPerScreenPx, label };
}

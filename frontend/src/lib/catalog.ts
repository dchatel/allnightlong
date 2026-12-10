import type { CatalogObject } from '$lib/state.svelte';

// Types d'objets d'OpenNGC, en français
export const OBJECT_TYPES: Record<string, string> = {
	G: 'Galaxie',
	GPair: 'Paire de galaxies',
	GTrpl: 'Triplet de galaxies',
	GGroup: 'Groupe de galaxies',
	OCl: 'Amas ouvert',
	GCl: 'Amas globulaire',
	'Cl+N': 'Amas et nébuleuse',
	EmN: 'Nébuleuse en émission',
	RfN: 'Nébuleuse par réflexion',
	HII: 'Région HII',
	PN: 'Nébuleuse planétaire',
	SNR: 'Rémanent de supernova',
	Neb: 'Nébuleuse',
	DrkN: 'Nébuleuse obscure',
	'*Ass': 'Association d’étoiles'
};

export function objectType(obj: CatalogObject) {
	const label = OBJECT_TYPES[obj.type] ?? obj.type;
	return obj.hubble ? `${label} (${obj.hubble})` : label;
}

const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');

// Une décimale sous 10′, aucune au-delà : « 9,3 », « 178 »
const arcmin = (v: number) => decimal(v, v < 10 ? 1 : 0).replace(/,0$/, '');

// « 90′ × 60′ », « 9,3′ »
export function objectSize(obj: CatalogObject) {
	if (obj.majAx == null) return '';
	return obj.minAx != null ? `${arcmin(obj.majAx)}′ × ${arcmin(obj.minAx)}′` : `${arcmin(obj.majAx)}′`;
}

// Résumé d'une ligne : nom usuel, type, magnitude, taille
export function objectSummary(obj: CatalogObject) {
	return [
		obj.commonNames[0],
		objectType(obj),
		obj.magnitude != null ? `mag ${decimal(obj.magnitude, 1)}` : '',
		objectSize(obj)
	].filter(Boolean).join(' · ');
}

// [degrés ou heures, minutes, secondes], secondes arrondies à 10^-digits près
function sexagesimal(value: number, digits = 0): [number, number, number] {
	const unit = 10 ** digits;
	let total = Math.round(Math.abs(value) * 3600 * unit);
	const s = (total % (60 * unit)) / unit;
	total = Math.floor(total / (60 * unit));
	return [Math.floor(total / 60), total % 60, s];
}
const two = (n: number) => String(n).padStart(2, '0');

// Champs d'une nouvelle cible tirés du catalogue, au format des fiches (lu par parseSexagesimal :
// signe « - » ASCII, pas le « − » typographique)
export function targetFromObject(obj: CatalogObject): Record<string, string> {
	// Secondes de temps au dixième : arrondies à l'unité, l'AD bougerait de 7″
	const [h, m, s] = sexagesimal(obj.ra / 15, 1);
	const [d, dm, ds] = sexagesimal(obj.dec);
	const plain = (v: number | null, digits: number) => (v == null ? '' : v.toFixed(digits));
	return {
		name: obj.name,
		usualName: obj.commonNames[0] ?? '',
		constellation: obj.constellation,
		otherDesignations: obj.designations.join(', '),
		type: objectType(obj),
		magnitude: plain(obj.magnitude, 1),
		colorIndex: plain(obj.colorIndex, 2),
		surfBrightness: plain(obj.surfBrightness, 1),
		size: objectSize(obj).replace(/′/g, "'").replace(' × ', ' x '),
		ra: `${two(h)}h ${two(m)}m ${s.toFixed(1).padStart(4, '0')}s`,
		dec: `${obj.dec < 0 ? '-' : '+'}${two(d)}° ${two(dm)}' ${two(ds)}"`
	};
}

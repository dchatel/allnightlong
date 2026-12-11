// Événements à venir pour un lieu, calculés localement (astronomy-engine) : phases et périodes sans
// Lune, étoiles filantes, rapprochements, oppositions et élongations, éclipses.
// Toutes les heures sont des instants (ms) ; l'affichage choisit l'heure locale ou TU.
import {
	AngleBetween, Body, Equator, GeoVector, Horizon, Illumination, MakeTime, NextLocalSolarEclipse, NextLunarEclipse,
	NextMoonQuarter, SearchLocalSolarEclipse, SearchLunarEclipse, SearchMaxElongation, SearchMoonQuarter,
	SearchRelativeLongitude, SearchSunLongitude, Spherical, VectorFromSphere, type Observer, type Vector
} from 'astronomy-engine';
import { horizonAt, makeObserver, moonAltitude, moonIllumination, nightEvents, sunAltitude, targetHorizontal } from '$lib/astro';
import { currentNightDate, shiftNight } from '$lib/planning';
import type { Location } from '$lib/state.svelte';

// Types d'événements, chacun masquable dans la vue « À venir »
export type EventType = 'moonPhase' | 'moonFree' | 'meteors' | 'moonPlanet' | 'planets' | 'moonStar' | 'planet' | 'eclipse';

export const EVENT_TYPES: { key: EventType; label: string; icon: string }[] = [
	{ key: 'moonPhase', label: 'Phases de la Lune', icon: '🌓' },
	{ key: 'moonFree', label: 'Périodes sans Lune', icon: '🌑' },
	{ key: 'meteors', label: 'Étoiles filantes', icon: '☄' },
	{ key: 'moonPlanet', label: 'Lune et planètes', icon: '☾' },
	{ key: 'planets', label: 'Planètes entre elles', icon: '⚭' },
	{ key: 'moonStar', label: 'Lune et étoiles ou amas', icon: '✦' },
	{ key: 'planet', label: 'Oppositions et élongations', icon: '♃' },
	{ key: 'eclipse', label: 'Éclipses', icon: '◐' }
];

export interface SkyEvent {
	id: string;
	type: EventType;
	icon: string;
	time: number;
	// Fin d'une période (périodes sans Lune) et soir de sa dernière nuit
	end?: number;
	endNight?: string;
	// Soir de la nuit concernée (« AAAA-MM-JJ »)
	nightDate: string;
	title: string;
	// Titre court pour une case du calendrier
	short: string;
	// Détails sans les heures (ajoutées à l'affichage selon le réglage)
	detail: string;
	// Appréciation lisible sans couleur (« favorable », « gênée par la Lune »…)
	verdict?: string;
	// Noms de l'objet du ciel profond concerné, pour retrouver la cible correspondante
	objects?: string[];
}

// Désignations comparables : « M 45 », « M45 », « m-45 » → « m45 » (comme le catalogue)
const nameKey = (name: string) => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s_\-.]/g, '');

// Cible de l'utilisateur concernée par un événement (désignation principale, nom usuel ou autre désignation)
export function eventTarget<T extends { name?: string; usualName?: string; otherDesignations?: string }>(e: SkyEvent, targets: T[]): T | null {
	if (!e.objects?.length) return null;
	const wanted = new Set(e.objects.map(nameKey));
	return targets.find(t => [t.name, t.usualName, ...(t.otherDesignations ?? '').split(/[,;/]/)]
		.some(n => n && wanted.has(nameKey(n.trim())))) ?? null;
}

// --- Grands essaims (IMO) : longitude solaire du maximum (J2000), ZHR, radiant ---
const SHOWERS = [
	{ name: 'Quadrantides', lon: 283.15, zhr: 110, ra: 15.33, dec: 49.5 },
	{ name: 'Lyrides', lon: 32.32, zhr: 18, ra: 18.07, dec: 33.3 },
	{ name: 'Êta Aquarides', lon: 45.5, zhr: 50, ra: 22.53, dec: -1.0 },
	{ name: 'Delta Aquarides du Sud', lon: 127.0, zhr: 25, ra: 22.67, dec: -16.4 },
	{ name: 'Perséides', lon: 140.0, zhr: 100, ra: 3.2, dec: 58.0 },
	{ name: 'Draconides', lon: 195.4, zhr: 10, ra: 17.47, dec: 54.0 },
	{ name: 'Orionides', lon: 208.0, zhr: 20, ra: 6.33, dec: 15.5 },
	{ name: 'Léonides', lon: 235.27, zhr: 15, ra: 10.27, dec: 21.6 },
	{ name: 'Géminides', lon: 262.2, zhr: 150, ra: 7.47, dec: 32.2 },
	{ name: 'Ursides', lon: 270.7, zhr: 10, ra: 14.47, dec: 75.3 }
];

// Objets brillants que la Lune approche souvent (J2000)
const STARS = [
	{ name: 'Pléiades', near: 'des Pléiades (M 45)', ra: 3.791, dec: 24.12, objects: ['M 45', 'Pléiades', 'Pleiades', 'Mel 22'] },
	{ name: 'Aldébaran', near: 'd’Aldébaran', ra: 4.599, dec: 16.51 },
	{ name: 'Ruche', near: 'de la Ruche (M 44)', ra: 8.667, dec: 19.67, objects: ['M 44', 'Ruche', 'Praesepe', 'Beehive Cluster', 'NGC 2632'] },
	{ name: 'Régulus', near: 'de Régulus', ra: 10.139, dec: 11.97 },
	{ name: 'Épi', near: 'de l’Épi (Spica)', ra: 13.42, dec: -11.16 },
	{ name: 'Antarès', near: 'd’Antarès', ra: 16.49, dec: -26.43 }
];

const PLANETS: { body: Body; name: string; de: string }[] = [
	{ body: Body.Mercury, name: 'Mercure', de: 'de Mercure' },
	{ body: Body.Venus, name: 'Vénus', de: 'de Vénus' },
	{ body: Body.Mars, name: 'Mars', de: 'de Mars' },
	{ body: Body.Jupiter, name: 'Jupiter', de: 'de Jupiter' },
	{ body: Body.Saturn, name: 'Saturne', de: 'de Saturne' }
];

const MOON_LIMIT = 5;
const PLANET_LIMIT = 3;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RAD = Math.PI / 180;

const nightOf = (t: number) => currentNightDate(new Date(t));
const deg = (v: number) => `${Math.round(v * 10) / 10}`.replace('.', ',');

function sphereSeparation(a: { ra: number; dec: number }, b: { ra: number; dec: number }) {
	const cos = Math.sin(a.dec * RAD) * Math.sin(b.dec * RAD) + Math.cos(a.dec * RAD) * Math.cos(b.dec * RAD) * Math.cos((a.ra - b.ra) * 15 * RAD);
	return Math.acos(Math.min(1, Math.max(-1, cos))) / RAD;
}

function starVector(star: { ra: number; dec: number }, t: number): Vector {
	return VectorFromSphere(new Spherical(star.dec, star.ra * 15, 1), MakeTime(new Date(t)));
}

// Minimum d'une fonction sur [a, b] (unimodale autour du minimum), à une minute près
function refineMinimum(f: (t: number) => number, a: number, b: number) {
	while (b - a > 60_000) {
		const m1 = a + (b - a) / 3, m2 = b - (b - a) / 3;
		if (f(m1) < f(m2)) b = m2;
		else a = m1;
	}
	return (a + b) / 2;
}

// Minima locaux d'une distance échantillonnée, sous un seuil, affinés
function closeApproaches(f: (t: number) => number, from: number, to: number, step: number, below: number) {
	const found: number[] = [];
	let prev2 = f(from - step), prev1 = f(from);
	for (let t = from + step; t <= to + step; t += step) {
		const cur = f(t);
		if (prev1 < prev2 && prev1 <= cur && prev1 < below) found.push(refineMinimum(f, t - 2 * step, t));
		prev2 = prev1;
		prev1 = cur;
	}
	return found;
}

// Hauteur minimale réelle dans une direction : horizon du lieu, et 5° au moins
function clearAltitude(location: Location, az: number) {
	return Math.max(5, location.horizon ? horizonAt(location.horizon, az) : 0);
}

// Meilleur moment de la nuit pour voir deux astres proches : séparation la plus faible
// quand les deux sont au-dessus de l'horizon réel et que le ciel est assez sombre
function bestNightView(
	location: Location, observer: Observer, nightDate: string, sunBelow: number,
	a: (date: Date) => { ra: number; dec: number }, b: (date: Date) => { ra: number; dec: number }
) {
	const start = Date.parse(`${nightDate}T12:00:00Z`) - (location.lon / 15) * HOUR;
	let best: { t: number; sep: number; alt: number } | null = null;
	for (let t = start + 4 * HOUR; t <= start + 20 * HOUR; t += 10 * 60_000) {
		const date = new Date(t);
		if (sunAltitude(date, observer) > sunBelow) continue;
		const pa = a(date), pb = b(date);
		const ha = Horizon(date, observer, pa.ra, pa.dec, 'normal');
		const hb = Horizon(date, observer, pb.ra, pb.dec, 'normal');
		if (ha.altitude < clearAltitude(location, ha.azimuth) || hb.altitude < clearAltitude(location, hb.azimuth)) continue;
		const sep = sphereSeparation(pa, pb);
		if (!best || sep < best.sep) best = { t, sep, alt: Math.min(ha.altitude, hb.altitude) };
	}
	return best;
}

const bodyCoords = (body: Body, observer: Observer) => (date: Date) => {
	const eq = Equator(body, date, observer, false, true);
	return { ra: eq.ra, dec: eq.dec };
};

// Soir de la dernière nuit d'une période de quelques mois
export function nightAfterMonths(fromNight: string, months: number) {
	const d = new Date(`${fromNight}T12:00:00`);
	d.setMonth(d.getMonth() + months);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Événements des nuits fromNight à lastNight (soirs « AAAA-MM-JJ »)
export function computeEvents(location: Location, fromNight: string, lastNight: string, darkLimit = -18): SkyEvent[] {
	const observer = makeObserver(location.lat, location.lon, location.elevationM);
	const from = Date.parse(`${fromNight}T12:00:00Z`) - (location.lon / 15) * HOUR;
	const to = Date.parse(`${lastNight}T12:00:00Z`) + DAY;
	const events: SkyEvent[] = [];
	const add = (e: Omit<SkyEvent, 'icon'>) =>
		events.push({ ...e, icon: EVENT_TYPES.find(k => k.key === e.type)!.icon });

	// 1. Phases de la Lune
	const QUARTERS = ['Nouvelle Lune', 'Premier quartier', 'Pleine Lune', 'Dernier quartier'];
	const QUARTER_ICONS = ['🌑', '🌓', '🌕', '🌗'];
	for (let q = SearchMoonQuarter(new Date(from)); q.time.date.getTime() < to; q = NextMoonQuarter(q)) {
		const t = q.time.date.getTime();
		events.push({ id: `q-${t}`, type: 'moonPhase', icon: QUARTER_ICONS[q.quarter], time: t, nightDate: nightOf(t), title: QUARTERS[q.quarter], short: QUARTERS[q.quarter], detail: '' });
	}

	// 2. Périodes sans Lune : nuits où la Lune est couchée (ou très fine) pendant les 3/4 de la nuit noire
	let run: { first: string; last: string; start: number; end: number; nights: number } | null = null;
	const closeRun = () => {
		if (run && run.nights >= 2) {
			add({
				id: `free-${run.first}`, type: 'moonFree', time: run.start, end: run.end, nightDate: run.first, endNight: run.last,
				title: 'Période sans Lune', short: `sans Lune · ${run.nights} nuits`,
				detail: `${run.nights} nuits où la Lune ne gêne pas la nuit noire`
			});
		}
		run = null;
	};
	for (let night = fromNight; night <= lastNight; night = shiftNight(night, 1)) {
		const ev = nightEvents(night, observer);
		const dusk = (darkLimit === -12 ? ev.nauticalDusk : ev.astroDusk)?.getTime();
		const dawn = (darkLimit === -12 ? ev.nauticalDawn : ev.astroDawn)?.getTime();
		let dark = false;
		if (dusk && dawn && dawn > dusk) {
			let free = 0, total = 0;
			for (let t = dusk; t <= dawn; t += 20 * 60_000) {
				const date = new Date(t);
				total++;
				if (moonAltitude(date, observer) < 0 || moonIllumination(date) < 10) free++;
			}
			dark = total > 0 && free / total >= 0.75;
			if (dark) {
				if (run) {
					run.last = night;
					run.end = dawn;
					run.nights++;
				} else run = { first: night, last: night, start: dusk, end: dawn, nights: 1 };
			}
		}
		if (!dark) closeRun();
	}
	closeRun();

	// 3. Étoiles filantes : maximum d'après la longitude du Soleil (équinoxe de la date)
	for (let year = new Date(from).getUTCFullYear(); year <= new Date(to).getUTCFullYear(); year++) {
		for (const shower of SHOWERS) {
			const lonOfDate = (shower.lon + 1.397 * ((year - 2000) / 100)) % 360;
			// Premier passage de l'année civile : chaque essaim une fois par an
			const peak = SearchSunLongitude(lonOfDate, new Date(Date.UTC(year, 0, 1)), 366)?.date.getTime();
			if (!peak || peak < from || peak >= to) continue;
			// Nuit la plus proche du maximum : le meilleur moment, radiant haut et ciel noir
			const night = nightOf(peak + 6 * HOUR);
			const start = Date.parse(`${night}T12:00:00Z`) - (location.lon / 15) * HOUR;
			let best: { t: number; alt: number; rate: number; moonUp: boolean } | null = null;
			for (let t = start + 4 * HOUR; t <= start + 20 * HOUR; t += 15 * 60_000) {
				const date = new Date(t);
				if (sunAltitude(date, observer) > -12) continue;
				const { alt } = targetHorizontal({ ra: shower.ra, dec: shower.dec }, date, observer);
				if (alt <= 0) continue;
				const moonUp = moonAltitude(date, observer) > 0;
				const moonFactor = moonUp ? 1 - (moonIllumination(date) / 100) * 0.8 : 1;
				const rate = shower.zhr * Math.sin(alt * RAD) * moonFactor;
				if (!best || rate > best.rate) best = { t, alt, rate, moonUp };
			}
			const illum = Math.round(moonIllumination(new Date(peak)));
			let verdict: string;
			if (!best) verdict = 'radiant sous l’horizon la nuit';
			else if (best.moonUp && illum > 50) verdict = 'gênée par la Lune';
			else if (best.alt < 25) verdict = 'radiant bas';
			else verdict = shower.zhr >= 50 ? 'très favorable' : 'favorable';
			add({
				id: `met-${shower.name}-${year}`, type: 'meteors', time: best?.t ?? peak, nightDate: night,
				title: shower.name, short: shower.name,
				detail: `jusqu'à ${shower.zhr} météores/h au zénith${best ? ` · environ ${Math.max(1, Math.round(best.rate))}/h au mieux, radiant à ${Math.round(best.alt)}°` : ''} · Lune ${illum} %${best ? (best.moonUp ? ', levée' : ', couchée à ce moment') : ''}`,
				verdict
			});
		}
	}

	// 4. Rapprochements : balayage géocentrique, puis le meilleur moment visible de la nuit
	const moonGeo = (t: number) => GeoVector(Body.Moon, new Date(t), true);
	const moonTopo = bodyCoords(Body.Moon, observer);
	const seen = new Set<string>();
	const approach = (
		type: EventType, key: string, tMin: number, limit: number, sunBelow: number,
		a: (date: Date) => { ra: number; dec: number }, b: (date: Date) => { ra: number; dec: number }, title: string, short: string, objects?: string[]
	) => {
		const nights = [nightOf(tMin)];
		const hour = new Date(tMin).getHours();
		if (hour >= 8 && hour < 16) nights.push(shiftNight(nights[0], -1));
		let best: { t: number; sep: number; alt: number; night: string } | null = null;
		for (const night of nights) {
			const view = bestNightView(location, observer, night, sunBelow, a, b);
			if (view && (!best || view.sep < best.sep)) best = { ...view, night };
		}
		if (!best || best.sep > limit || best.t < from || best.t >= to) return;
		const id = `${key}-${best.night}`;
		if (seen.has(id)) return;
		seen.add(id);
		add({ id, type, time: best.t, nightDate: best.night, title, short: `${short} ${deg(best.sep)}°`, objects, detail: `à ${deg(best.sep)}° · hauteur ${Math.round(best.alt)}°` });
	};

	for (const planet of PLANETS) {
		const f = (t: number) => AngleBetween(moonGeo(t), GeoVector(planet.body, new Date(t), true));
		for (const t of closeApproaches(f, from, to, 3 * HOUR, MOON_LIMIT + 2)) {
			approach('moonPlanet', `mp-${planet.name}`, t, MOON_LIMIT, -6, moonTopo, bodyCoords(planet.body, observer), `La Lune près ${planet.de}`, `Lune–${planet.name}`);
		}
	}
	for (const star of STARS) {
		const f = (t: number) => AngleBetween(moonGeo(t), starVector(star, t));
		const coords = () => ({ ra: star.ra, dec: star.dec });
		for (const t of closeApproaches(f, from, to, 3 * HOUR, MOON_LIMIT + 2)) {
			approach('moonStar', `ms-${star.name}`, t, MOON_LIMIT, -9, moonTopo, coords, `La Lune près ${star.near}`, `Lune–${star.name}`, 'objects' in star ? star.objects : undefined);
		}
	}
	for (let i = 0; i < PLANETS.length; i++) {
		for (let j = i + 1; j < PLANETS.length; j++) {
			const p = PLANETS[i], q = PLANETS[j];
			const f = (t: number) => AngleBetween(GeoVector(p.body, new Date(t), true), GeoVector(q.body, new Date(t), true));
			for (const t of closeApproaches(f, from, to, DAY, PLANET_LIMIT + 1)) {
				approach('planets', `pp-${p.name}-${q.name}`, t, PLANET_LIMIT, -6, bodyCoords(p.body, observer), bodyCoords(q.body, observer), `${p.name} et ${q.name} proches`, `${p.name}–${q.name}`);
			}
		}
	}

	// 5. Oppositions (Mars, Jupiter, Saturne) et plus grandes élongations (Mercure, Vénus)
	for (const planet of PLANETS.filter(p => [Body.Mars, Body.Jupiter, Body.Saturn].includes(p.body))) {
		const t = SearchRelativeLongitude(planet.body, 0, new Date(from)).date.getTime();
		if (t >= to) continue;
		const eq = Equator(planet.body, new Date(t), observer, true, true);
		const culmination = 90 - Math.abs(location.lat - eq.dec);
		const mag = Illumination(planet.body, new Date(t)).mag;
		add({
			id: `opp-${planet.name}-${t}`, type: 'planet', time: t, nightDate: nightOf(t),
			title: `Opposition ${planet.de}`, short: `Opposition ${planet.de}`,
			detail: `visible toute la nuit · magnitude ${deg(mag)} · au plus haut ${Math.round(culmination)}°`
		});
	}
	for (const planet of PLANETS.filter(p => p.body === Body.Mercury || p.body === Body.Venus)) {
		for (let start = from; ; ) {
			const e = SearchMaxElongation(planet.body, new Date(start));
			const t = e.time.date.getTime();
			if (t >= to) break;
			const evening = e.visibility === 'evening';
			add({
				id: `elo-${planet.name}-${t}`, type: 'planet', time: t, nightDate: nightOf(t),
				title: `${planet.name} au plus loin du Soleil`, short: `${planet.name} au plus loin`,
				detail: `${Math.round(e.elongation)}° du Soleil · visible ${evening ? 'le soir, après le coucher du Soleil' : 'le matin, avant le lever du Soleil'}`
			});
			start = t + 5 * DAY;
		}
	}

	// 6. Éclipses visibles depuis le lieu
	const LUNAR: Record<string, string> = { penumbral: 'Éclipse de Lune par la pénombre', partial: 'Éclipse partielle de Lune', total: 'Éclipse totale de Lune' };
	for (let e = SearchLunarEclipse(new Date(from)); e.peak.date.getTime() < to; e = NextLunarEclipse(e.peak)) {
		const peak = e.peak.date.getTime();
		const half = (e.sd_partial || e.sd_penum) * 60_000;
		const alts = [peak - half, peak, peak + half].map(t => moonAltitude(new Date(t), observer));
		if (Math.max(...alts) <= 0) continue;
		add({
			id: `lun-${peak}`, type: 'eclipse', time: peak, nightDate: nightOf(peak),
			title: LUNAR[e.kind] ?? 'Éclipse de Lune', short: 'Éclipse de Lune',
			detail: `Lune à ${Math.round(Math.max(0, alts[1]))}° au maximum${e.sd_total ? ` · totalité ${Math.round(2 * e.sd_total)} min` : ''}`,
			verdict: alts[1] > 0 ? undefined : 'en partie seulement (Lune basse)'
		});
	}
	const SOLAR: Record<string, string> = { partial: 'Éclipse partielle de Soleil', annular: 'Éclipse annulaire de Soleil', total: 'Éclipse totale de Soleil' };
	for (let e = SearchLocalSolarEclipse(new Date(from), observer); e.peak.time.date.getTime() < to; e = NextLocalSolarEclipse(e.peak.time, observer)) {
		const peak = e.peak.time.date.getTime();
		if (Math.max(e.partial_begin.altitude, e.peak.altitude, e.partial_end.altitude) <= 0) continue;
		add({
			id: `sol-${peak}`, type: 'eclipse', time: peak, nightDate: nightOf(peak),
			title: SOLAR[e.kind] ?? 'Éclipse de Soleil', short: 'Éclipse de Soleil',
			detail: `${Math.round(e.obscuration * 100)} % du Soleil caché · Soleil à ${Math.round(Math.max(0, e.peak.altitude))}° · filtre solaire indispensable`
		});
	}

	return events.filter(e => e.time >= from || (e.end ?? 0) >= from).sort((a, b) => a.time - b.time);
}

// Calculs gardés en mémoire : lieu, nuits et nuit utile identiques donnent les mêmes événements
const cache = new Map<string, SkyEvent[]>();
export function cachedEvents(location: Location, fromNight: string, lastNight: string, darkLimit = -18) {
	const key = [location.id, location.lat, location.lon, JSON.stringify(location.horizon?.alt?.slice(0, 4) ?? null), fromNight, lastNight, darkLimit].join('|');
	let events = cache.get(key);
	if (!events) {
		events = computeEvents(location, fromNight, lastNight, darkLimit);
		if (cache.size > 20) cache.clear();
		cache.set(key, events);
	}
	return events;
}

// Événements qui concernent une nuit : ceux de la nuit, et la période sans Lune qui la contient
export function eventsOfNight(events: SkyEvent[], nightDate: string) {
	return events.filter(e => e.nightDate === nightDate || (e.endNight && e.nightDate <= nightDate && nightDate <= e.endNight));
}

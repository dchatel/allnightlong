import { Body, Equator, type Observer } from 'astronomy-engine';
import { horizonAt, makeObserver, moonAltitude, moonIllumination, nightEvents, sunAltitude, targetCoords, targetHorizontal } from '$lib/astro';
import type { Location } from '$lib/state.svelte';

// Planification d'une nuit : pour chaque cible, l'état de chaque pas de 5 minutes entre le coucher et
// le lever du Soleil, regroupé en créneaux. Un créneau utile est au-dessus de l'horizon réel du lieu
// et de sa hauteur minimale, dans la nuit choisie (astronomique ou nautique), assez loin de la Lune.

export type SlotState = 'below' | 'tree' | 'obstacle' | 'low' | 'twilight' | 'moon' | 'useful';

// Raison affichée sur un créneau hachuré (la cible est levée, mais un critère manque)
export const SLOT_REASONS: Record<SlotState, string> = {
	below: 'sous l’horizon',
	tree: 'arbre',
	obstacle: 'obstacle',
	low: 'trop bas',
	twilight: 'crépuscule',
	moon: 'Lune',
	useful: 'utile'
};

export interface PlanSettings {
	planTwilight: 'astro' | 'nautical';
	planMoonNew: number;
	planMoonFull: number;
}

export interface ForecastReading {
	time: string; // « AAAA-MM-JJ HH:MM » TU
	cloudLow: number | null;
	cloudMid: number | null;
	cloudHigh: number | null;
}

export interface Segment {
	from: number;
	to: number;
	state: SlotState;
}

export interface TargetPlan {
	target: any;
	segments: Segment[];
	usefulMinutes: number;
	// Part du créneau utile que la prévision annonce dégagée ; null sans prévision
	clearMinutes: number | null;
	maxAltitude: number | null;
	// Heure du passage au plus haut pendant la nuit noire (toute la nuit s'il n'y en a pas) (ms)
	bestTime: number | null;
}

export const STEP_MS = 5 * 60_000;

// Ciel dégagé pour l'heure : peu de nuages bas et moyens, voile d'altitude modéré
export function isClear(reading: ForecastReading | undefined) {
	if (!reading || reading.cloudLow == null || reading.cloudMid == null) return null;
	return Math.max(reading.cloudLow, reading.cloudMid) <= 30 && (reading.cloudHigh ?? 0) <= 60;
}

// Distance minimale à la Lune (°) selon son illumination : planMoonNew à la nouvelle Lune, planMoonFull à la pleine
export function requiredMoonDistance(settings: PlanSettings, illumination: number) {
	return settings.planMoonNew + (settings.planMoonFull - settings.planMoonNew) * (illumination / 100);
}

function separation(a: { ra: number; dec: number }, b: { ra: number; dec: number }) {
	const r = Math.PI / 180;
	const cos = Math.sin(a.dec * r) * Math.sin(b.dec * r) + Math.cos(a.dec * r) * Math.cos(b.dec * r) * Math.cos((a.ra - b.ra) * 15 * r);
	return Math.acos(Math.min(1, Math.max(-1, cos))) / r;
}

// Nuit du soir nightDate (« AAAA-MM-JJ ») : du coucher au lever du Soleil (16 h → 8 h TU à défaut)
export function nightFrame(nightDate: string, location: Location, stepMs = STEP_MS) {
	const observer = makeObserver(location.lat, location.lon, location.elevationM);
	const events = nightEvents(nightDate, observer);
	const fallback = Date.parse(`${nightDate}T16:00:00Z`);
	const t0 = events.sunset?.getTime() ?? fallback;
	const t1 = events.sunrise?.getTime() ?? fallback + 16 * 3_600_000;
	const times: number[] = [];
	for (let t = Math.ceil(t0 / stepMs) * stepMs; t <= t1; t += stepMs) times.push(t);
	return { observer, events, t0, t1, times };
}

export function planNight(
	nightDate: string,
	location: Location,
	targets: any[],
	settings: PlanSettings,
	forecast: ForecastReading[],
	// Pas plus long pour les vues de plusieurs nuits (15 min : durées à un quart d'heure près)
	stepMs = STEP_MS
) {
	const { observer, events, t0, t1, times } = nightFrame(nightDate, location, stepMs);
	const darkLimit = settings.planTwilight === 'nautical' ? -12 : -18;

	// Soleil et Lune, une fois par pas pour toutes les cibles
	const sky = times.map(t => {
		const date = new Date(t);
		const moonEq = Equator(Body.Moon, date, observer as Observer, false, true);
		return {
			t,
			sun: sunAltitude(date, observer),
			moonAlt: moonAltitude(date, observer),
			moon: { ra: moonEq.ra, dec: moonEq.dec }
		};
	});
	const middle = new Date((t0 + t1) / 2);
	const illumination = moonIllumination(middle);
	const moonLimit = requiredMoonDistance(settings, illumination);

	const byHour = new Map(forecast.map(r => [r.time, r]));
	const hourKey = (t: number) => {
		const d = new Date(t);
		return `${d.toISOString().slice(0, 13).replace('T', ' ')}:00`;
	};

	const plans: TargetPlan[] = [];
	for (const target of targets) {
		const coords = targetCoords(target);
		if (!coords) continue;
		const states: SlotState[] = [];
		let usefulSteps = 0, clearSteps = 0, known = false, maxAlt = -90, bestTime: number | null = null;
		let darkMax = -90, darkBest: number | null = null;
		for (const s of sky) {
			const { alt, az } = targetHorizontal(coords, new Date(s.t), observer);
			let state: SlotState;
			if (alt < 0) state = 'below';
			else if (location.horizon && alt < horizonAt(location.horizon, az)) {
				const i = Math.round(((az % 360) + 360) % 360) % 360;
				state = location.horizon.veg?.[i] ? 'tree' : 'obstacle';
			} else if (location.minAltitude != null && alt < location.minAltitude) state = 'low';
			else if (s.sun > darkLimit) state = 'twilight';
			else if (s.moonAlt > 0 && separation(coords, s.moon) < moonLimit) state = 'moon';
			else state = 'useful';
			states.push(state);
			if (alt > maxAlt) {
				maxAlt = alt;
				bestTime = s.t;
			}
			if (s.sun <= darkLimit && alt > darkMax) {
				darkMax = alt;
				darkBest = s.t;
			}
			if (state === 'useful') {
				usefulSteps++;
				const clear = isClear(byHour.get(hourKey(s.t)));
				if (clear !== null) known = true;
				if (clear) clearSteps++;
			}
		}
		const segments: Segment[] = [];
		states.forEach((state, i) => {
			const last = segments[segments.length - 1];
			if (last && last.state === state) last.to = sky[i].t + stepMs;
			else segments.push({ from: sky[i].t, to: Math.min(sky[i].t + stepMs, t1), state });
		});
		if (darkBest !== null) {
			maxAlt = darkMax;
			bestTime = darkBest;
		}
		plans.push({
			target,
			segments,
			usefulMinutes: (usefulSteps * stepMs) / 60_000,
			clearMinutes: known ? (clearSteps * stepMs) / 60_000 : null,
			maxAltitude: maxAlt > 0 ? Math.round(maxAlt) : null,
			bestTime: maxAlt > 0 ? bestTime : null
		});
	}

	// Lune au-dessus de l'horizon pendant la nuit
	const moonUp: Segment[] = [];
	for (const s of sky) {
		const up = s.moonAlt > 0;
		const last = moonUp[moonUp.length - 1];
		if (up && last && last.to >= s.t) last.to = s.t + stepMs;
		else if (up) moonUp.push({ from: s.t, to: s.t + stepMs, state: 'useful' });
	}

	// Hauteur du Soleil à chaque pas, pour la bande de la nuit
	const sun = sky.map(s => ({ t: s.t, alt: s.sun }));

	// Nuit sans nuit noire (été aux latitudes moyennes) : le Soleil ne descend jamais assez bas
	const hasDark = sky.some(s => s.sun <= darkLimit);

	return { t0, t1, events, observer, illumination, moonLimit, moonUp, darkLimit, sun, hasDark, plans };
}

// Heure locale (« 21:05 ») : la planification se lit à l'heure de la montre
const localFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const utcFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
export function localTime(t: number | Date | null | undefined) {
	return planTime(t, false);
}

// Heure de la planification : locale ou TU, selon le réglage
export function planTime(t: number | Date | null | undefined, utc: boolean) {
	if (t == null) return '';
	return (utc ? utcFormat : localFormat).format(typeof t === 'number' ? new Date(t) : t);
}

// Heure ronde (0 à 23) d'un instant, en heure locale ou en TU
export function planHour(t: number, utc: boolean) {
	const d = new Date(t);
	return utc ? d.getUTCHours() : d.getHours();
}

// « 3 h 05 », « 45 min »
export function minutesText(minutes: number) {
	const m = Math.round(minutes);
	if (m <= 0) return '0 min';
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

// Nuit en cours : avant midi (heure locale), c'est encore celle qui a commencé la veille au soir
export function currentNightDate(now = new Date()) {
	const d = new Date(now);
	if (d.getHours() < 12) d.setDate(d.getDate() - 1);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftNight(nightDate: string, days: number) {
	const d = new Date(`${nightDate}T12:00:00`);
	d.setDate(d.getDate() + days);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

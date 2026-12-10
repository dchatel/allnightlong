import {
	appState, favoriteImage, formatDate, parseLegacyCoords, type WeatherReading
} from '$lib/state.svelte';
import { makeObserver, moonAltitude, moonIllumination, targetAltitude, targetCoords, utcDate } from '$lib/astro';
import { moonCoords, observationsInPeriod, separation } from '$lib/reportData';

// Tableau CSV des observations d'une période : une ligne par observation et par cible.
// Les valeurs restent des nombres (durées en minutes, degrés, %) pour que le tableur puisse calculer ;
// le backend écrit les décimales avec le séparateur choisi.

export interface CsvOptions {
	// « ; » et virgule décimale (Excel en français) ou « , » et point décimal
	separator: 'semicolon' | 'comma';
	// Coordonnées et altitude du lieu (le nom reste)
	showCoordinates: boolean;
}

export type CsvValue = string | number | null;

const round = (value: number, digits = 0) => {
	const f = 10 ** digits;
	return Math.round(value * f) / f;
};
const hhmm = (text: string | null | undefined) => (text && text.length > 10 ? text.slice(11, 16) : '');
const numberOrNull = (value: unknown) => {
	if (value === null || value === undefined || value === '') return null;
	const n = Number(String(value).replace(',', '.'));
	return Number.isFinite(n) ? n : null;
};

// Moyenne d'une mesure sur les relevés gardés
function mean(readings: WeatherReading[], field: keyof WeatherReading, digits: number) {
	const values = readings.map(r => r[field] as number | null).filter((v): v is number => v != null && !Number.isNaN(v));
	return values.length ? round(values.reduce((a, b) => a + b, 0) / values.length, digits) : null;
}

export async function csvTable(from: string, to: string, options: CsvOptions) {
	const list = observationsInPeriod(from, to);
	const columns = [
		'Date', 'Nuit du', 'Début TU', 'Fin TU', 'Durée (min)',
		'Cible', 'Nom usuel', 'Type', 'Constellation', 'AD', 'Déc.',
		'Lieu', ...(options.showCoordinates ? ['Latitude', 'Longitude', 'Altitude du lieu (m)'] : []), 'Bortle',
		'Instrument', 'Capteur', 'Filtre', 'Temp. capteur (°C)',
		'Pose unitaire (s)', 'Poses totales', 'Bonnes', 'Passables', 'Mauvaises',
		'Intégration du champ (min)', 'Temps total (min)',
		'Hauteur notée (°)', 'Hauteur au milieu (°)', 'Hauteur max (°)',
		'Lune (%)', 'Hauteur de la Lune (°)', 'Distance à la Lune (°)',
		'Nuages bas (%)', 'Nuages moyens (%)', 'Nuages hauts (%)', 'Seeing (″)', 'Température (°C)', 'Humidité (%)',
		'Images', 'Photo principale', 'Notes de l\'observation', 'Notes de la cible'
	];
	const rows: CsvValue[][] = [];

	for (const obs of list) {
		if (obs.sessionId) await appState.loadWeather(obs.sessionId);
		const location = appState.locationById(obs.locationId);
		const point = location ?? parseLegacyCoords(obs.legacyLocation);
		const observer = point ? makeObserver(point.lat, point.lon, location?.elevationM) : null;
		const t0 = obs.start?.length > 10 ? utcDate(obs.start).getTime() : null;
		const t1 = obs.end?.length > 10 ? utcDate(obs.end).getTime() : null;
		const hasWindow = t0 != null && t1 != null && t1 > t0;
		const middle = hasWindow ? new Date((t0! + t1!) / 2) : null;
		const moonPosition = middle && observer ? moonCoords(middle, observer) : null;

		// Météo : relevés du créneau, élargi de la marge des réglages
		const readings: WeatherReading[] = obs.sessionId ? appState.weatherBySession[obs.sessionId] ?? [] : [];
		const margin = appState.settings.weatherMarginHours * 3_600_000;
		const kept = hasWindow
			? readings.filter(r => {
					const t = utcDate(r.time).getTime();
					return t >= t0! - margin && t <= t1! + margin;
				})
			: readings;

		const sub = numberOrNull(obs.subExposure);
		const minutes = (count: unknown) => (sub != null && numberOrNull(count) != null ? round((numberOrNull(count)! * sub) / 60, 1) : null);
		const bortle = numberOrNull(obs.bortle) ?? location?.bortle ?? null;
		const images = obs.images ?? [];

		for (const row of obs.targets ?? []) {
			const target = appState.targets.find(t => t.id === row.targetId);
			if (!target) continue;
			const coords = targetCoords(target);
			let altMiddle: number | null = null, altMax: number | null = null, moonDistance: number | null = null;
			if (observer && coords && hasWindow) {
				let max = -90;
				for (let t = t0!; t <= t1!; t += 10 * 60_000) max = Math.max(max, targetAltitude(coords, new Date(t), observer));
				altMiddle = round(targetAltitude(coords, middle!, observer));
				altMax = round(max);
			}
			if (coords && moonPosition) moonDistance = round(separation(coords, moonPosition));
			const main = favoriteImage(obs, target.id);

			rows.push([
				formatDate(obs.start), obs.nightDate ? formatDate(obs.nightDate) : '', hhmm(obs.start), hhmm(obs.end),
				hasWindow ? round((t1! - t0!) / 60_000) : null,
				target.name, target.usualName ?? '', target.type ?? '', target.constellation ?? '', target.ra ?? '', target.dec ?? '',
				location?.label ?? obs.legacyLocation ?? '',
				...(options.showCoordinates
					? [location ? round(location.lat, 5) : null, location ? round(location.lon, 5) : null, location?.elevationM != null ? round(location.elevationM) : null]
					: []),
				bortle,
				obs.instrument ?? '', obs.sensor ?? '', obs.filter ?? '', numberOrNull(obs.sensorTemp),
				sub, numberOrNull(obs.imgTotal), numberOrNull(obs.imgGood), numberOrNull(obs.imgPass), numberOrNull(obs.imgBad),
				minutes(obs.imgGood), minutes(obs.imgTotal),
				numberOrNull(String(row.altitude ?? '').replace('°', '')), altMiddle, altMax,
				middle ? round(moonIllumination(middle)) : null,
				middle && observer ? round(moonAltitude(middle, observer)) : null,
				moonDistance,
				mean(kept, 'cloudLow', 0), mean(kept, 'cloudMid', 0), mean(kept, 'cloudHigh', 0),
				mean(kept, 'seeing', 2), mean(kept, 'temp', 1), mean(kept, 'humidity', 0),
				images.length, main && !main.missing ? main.path : '',
				obs.notes ?? '', row.notes ?? ''
			]);
		}
	}
	return { columns, rows, count: list.length };
}

import { Body, Equator, type Observer } from 'astronomy-engine';
import {
	appState, favoriteImage, formatDate, formatWcsSummary, horizonAt, imageTitle, IMAGE_KINDS, monthLabel,
	parseLegacyCoords, type ObservationImage, type WeatherReading
} from '$lib/state.svelte';
import {
	makeObserver, moonAltitude, moonIllumination, nightEvents, targetAltitude, targetCoords, targetHorizontal, utcDate
} from '$lib/astro';

// Données d'une fiche PDF : tout ce que l'app sait de l'observation, déjà mis en forme (le gabarit
// Typst ne fait que placer les textes). Les calculs astronomiques sont faits ici, avec astronomy-engine.

export type ReportPaper = 'a4' | 'a5';
export type ReportStyle = 'a' | 'b' | 'c';

export interface ReportOptions {
	style: ReportStyle;
	paper: ReportPaper;
	showLocation: boolean;
	// Vignettes de toutes les images (sinon : la photo principale seule, les autres décrites)
	allImages: boolean;
	// Résumé : l'essentiel, une page par observation ; complet : tout ce que l'app sait
	detail: 'summary' | 'full';
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (date: Date | null | undefined) => (date ? `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}` : '');
const decimal = (value: number | null | undefined, digits: number) =>
	value == null || Number.isNaN(value) ? '' : value.toFixed(digits).replace('.', ',');

// « 85 min » → « 1 h 25 »
function duration(minutes: number) {
	if (!(minutes > 0)) return '';
	const m = Math.round(minutes);
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)}`;
}

// Écart angulaire (degrés) entre deux points du ciel, AD en heures
export function separation(a: { ra: number; dec: number }, b: { ra: number; dec: number }) {
	const r = Math.PI / 180;
	const cos = Math.sin(a.dec * r) * Math.sin(b.dec * r) + Math.cos(a.dec * r) * Math.cos(b.dec * r) * Math.cos((a.ra - b.ra) * 15 * r);
	return Math.acos(Math.min(1, Math.max(-1, cos))) / r;
}

export function moonCoords(date: Date, observer: Observer) {
	const eq = Equator(Body.Moon, date, observer, false, true);
	return { ra: eq.ra, dec: eq.dec };
}

const WEATHER_COLUMNS: { field: keyof WeatherReading; label: string; digits: number }[] = [
	{ field: 'cloudLow', label: 'Nuages bas %', digits: 0 },
	{ field: 'cloudMid', label: 'Moyens %', digits: 0 },
	{ field: 'cloudHigh', label: 'Hauts %', digits: 0 },
	{ field: 'seeing', label: 'Seeing ″', digits: 2 },
	{ field: 'index1', label: 'Indice 1', digits: 0 },
	{ field: 'index2', label: 'Indice 2', digits: 0 },
	{ field: 'jetStream', label: 'Jet m/s', digits: 0 },
	{ field: 'temp', label: 'Temp. °C', digits: 1 },
	{ field: 'humidity', label: 'Humidité %', digits: 0 },
	{ field: 'dewPoint', label: 'Rosée °C', digits: 1 }
];

export async function observationReport(obs: any, options: ReportOptions) {
	if (obs.sessionId) await appState.loadWeather(obs.sessionId);

	const location = appState.locationById(obs.locationId);
	const point = location ?? parseLegacyCoords(obs.legacyLocation);
	const observer = point ? makeObserver(point.lat, point.lon, location?.elevationM) : null;
	const t0 = obs.start?.length > 10 ? utcDate(obs.start).getTime() : null;
	const t1 = obs.end?.length > 10 ? utcDate(obs.end).getTime() : null;
	const hasWindow = t0 != null && t1 != null && t1 > t0;
	const middle = hasWindow ? new Date((t0! + t1!) / 2) : null;

	const rows = (obs.targets ?? []).map((row: any) => ({ row, target: appState.targets.find(t => t.id === row.targetId) })).filter((r: any) => r.target);

	// --- Cibles : hauteurs calculées et distance à la Lune ---
	const targets = rows.map(({ row, target }: any) => {
		const coords = targetCoords(target);
		let altMiddle = '', altMax = '', moonDistance = '';
		if (observer && coords && hasWindow) {
			let max = -90;
			for (let t = t0!; t <= t1!; t += 10 * 60_000) max = Math.max(max, targetAltitude(coords, new Date(t), observer));
			altMiddle = `${Math.round(targetAltitude(coords, middle!, observer))}°`;
			altMax = `${Math.round(max)}°`;
			moonDistance = `${Math.round(separation(coords, moonCoords(middle!, observer)))}°`;
		}
		return {
			name: target.name,
			usualName: target.usualName ?? '',
			type: target.type ?? '',
			constellation: target.constellation ?? '',
			designations: target.otherDesignations ?? '',
			magnitude: target.magnitude ?? '',
			size: target.size ?? '',
			ra: target.ra ?? '',
			dec: target.dec ?? '',
			altitudeEntered: row.altitude ? `${row.altitude}°`.replace('°°', '°') : '',
			altitudeMiddle: altMiddle,
			altitudeMax: altMax,
			moonDistance,
			notes: row.notes ?? ''
		};
	});

	// --- Courbes de hauteur pendant le créneau (± 30 min), toutes les 10 min ---
	let chart: any = null;
	if (observer && hasWindow) {
		const from = t0! - 30 * 60_000, to = t1! + 30 * 60_000;
		const times: number[] = [];
		for (let t = from; t <= to; t += 10 * 60_000) times.push(t);
		const series = rows
			.map(({ target }: any) => ({ name: target.name, coords: targetCoords(target) }))
			.filter((s: any) => s.coords)
			.map((s: any) => ({
				name: s.name,
				alt: times.map(t => Math.round(targetAltitude(s.coords, new Date(t), observer) * 10) / 10),
				// Horizon du lieu dans la direction de la cible
				horizon: location?.horizon
					? times.map(t => Math.round(horizonAt(location.horizon, targetHorizontal(s.coords, new Date(t), observer).az) * 10) / 10)
					: null
			}));
		chart = {
			// Position (0 → 1) du créneau dans l'axe du temps
			start: (t0! - from) / (to - from),
			end: (t1! - from) / (to - from),
			labels: times.filter((_, i) => i % 3 === 0).map(t => ({ at: (t - from) / (to - from), text: hhmm(new Date(t)) })),
			series,
			moon: times.map(t => Math.round(moonAltitude(new Date(t), observer) * 10) / 10),
			minAltitude: location?.minAltitude ?? null
		};
	}

	// --- Nuit et Lune ---
	const events = observer && obs.nightDate ? nightEvents(obs.nightDate, observer) : null;
	const moon = middle && observer
		? { illumination: `${Math.round(moonIllumination(middle))} %`, altitude: `${Math.round(moonAltitude(middle, observer))}°` }
		: middle
			? { illumination: `${Math.round(moonIllumination(middle))} %`, altitude: '' }
			: null;

	// --- Météo : relevés du créneau, élargi de la marge des réglages ---
	const readings: WeatherReading[] = obs.sessionId ? appState.weatherBySession[obs.sessionId] ?? [] : [];
	const margin = appState.settings.weatherMarginHours * 3_600_000;
	const kept = hasWindow
		? readings.filter(r => {
				const t = utcDate(r.time).getTime();
				return t >= t0! - margin && t <= t1! + margin;
			})
		: readings;
	// Bilan d'une ligne : plage de chaque mesure sur le créneau
	const range = (field: keyof WeatherReading, digits: number, unit: string) => {
		const values = kept.map(r => r[field] as number | null).filter((v): v is number => v != null && !Number.isNaN(v));
		if (!values.length) return '';
		const lo = Math.min(...values), hi = Math.max(...values);
		return lo === hi ? `${decimal(lo, digits)}${unit}` : `${decimal(lo, digits)}–${decimal(hi, digits)}${unit}`;
	};
	const weatherSummary = [
		['nuages bas', range('cloudLow', 0, ' %')],
		['moyens', range('cloudMid', 0, ' %')],
		['hauts', range('cloudHigh', 0, ' %')],
		['seeing', range('seeing', 1, '″')],
		['', range('temp', 0, ' °C')],
		['humidité', range('humidity', 0, ' %')]
	].filter(([, value]) => value).map(([label, value]) => (label ? `${label} ${value}` : value)).join(', ');

	const weather = kept.length
		? {
				columns: WEATHER_COLUMNS.filter(c => kept.some(r => r[c.field] != null)).map(c => ({ field: c.field, label: c.label })),
				rows: kept.map(r => ({
					time: r.time.slice(11, 16),
					...Object.fromEntries(WEATHER_COLUMNS.map(c => [c.field, decimal(r[c.field] as number | null, c.digits)]))
				})),
				sources: [...new Set(kept.map(r => r.source).filter(Boolean))].join(', ')
			}
		: null;

	// --- Images : la favorite (du champ ou d'une cible) en photo principale ---
	const images: ObservationImage[] = obs.images ?? [];
	const main = images.find(i => i.isFavorite) ?? images.find(i => (i.favoriteTargetIds ?? []).length) ?? images.find(i => i.kind !== 'carte') ?? images[0] ?? null;
	const nameOf = (id: number) => appState.targetName(id);
	const imageList = images.map(image => {
		const summary = image.wcsSummary ? formatWcsSummary(image.wcsSummary) : null;
		const shows = image.targetIds.length ? image.targetIds.map(nameOf).join(', ') : 'Champ entier';
		const favoriteOf = [image.isFavorite ? 'champ entier' : '', ...(image.favoriteTargetIds ?? []).map(nameOf)].filter(Boolean).join(', ');
		return {
			path: image.missing ? '' : image.path,
			missing: !!image.missing,
			main: image === main,
			title: imageTitle(image),
			kind: IMAGE_KINDS[image.kind] ?? image.kind,
			software: image.software,
			palette: image.palette,
			caption: image.caption,
			shows,
			favoriteOf,
			wcs: image.wcs && summary
				? {
						center: summary.center,
						field: summary.field,
						scale: summary.scale,
						orientation: summary.orientation,
						source: image.wcs.source.split(/[\\/]/).pop() ?? '',
						method: image.wcs.method,
						raw: image.wcs
					}
				: null
		};
	});

	const integration = (Number(obs.imgGood) || 0) * (Number(obs.subExposure) || 0) / 60;
	const total = (Number(obs.imgTotal) || 0) * (Number(obs.subExposure) || 0) / 60;
	const bortleNight = obs.bortle ?? null;
	const bortle = bortleNight ?? location?.bortle ?? null;

	return {
		options,
		footer: `All Night Long · fiche d'observation · ${formatDate(new Date().toISOString())}`,
		observation: {
			title: targets.map((t: any) => t.name).join(' · ') || 'Observation',
			subtitle: targets.map((t: any) => t.usualName).filter(Boolean).join(' · '),
			date: formatDate(obs.start),
			start: obs.start?.length > 10 ? `${obs.start.slice(11, 16)} TU` : '',
			end: obs.end?.length > 10 ? `${obs.end.slice(11, 16)} TU` : '',
			duration: hasWindow ? duration((t1! - t0!) / 60_000) : '',
			night: obs.nightDate ? formatDate(obs.nightDate) : '',
			location: options.showLocation
				? location
					? {
							label: location.label,
							coords: `${decimal(Math.abs(location.lat), 4)}° ${location.lat >= 0 ? 'N' : 'S'}, ${decimal(Math.abs(location.lon), 4)}° ${location.lon >= 0 ? 'E' : 'O'}`,
							elevation: location.elevationM != null ? `${Math.round(location.elevationM)} m` : ''
						}
					: obs.legacyLocation
						? { label: obs.legacyLocation, coords: '', elevation: '' }
						: null
				: null,
			bortle: bortle != null ? `${decimal(bortle, Number.isInteger(bortle) ? 0 : 1)}${bortleNight == null ? ' (lieu)' : ''}` : '',
			acquisition: {
				instrument: obs.instrument ?? '',
				sensor: obs.sensor ?? '',
				filter: obs.filter ?? '',
				sensorTemp: obs.sensorTemp ? `${obs.sensorTemp} °C`.replace('°C °C', '°C') : '',
				subExposure: obs.subExposure ? `${obs.subExposure} s` : '',
				total: obs.imgTotal ? `${obs.imgTotal}` : '',
				good: `${obs.imgGood ?? 0}`,
				pass: `${obs.imgPass ?? 0}`,
				bad: `${obs.imgBad ?? 0}`,
				integration: duration(integration),
				totalTime: duration(total)
			},
			poseConflict: (obs.poseConflict ?? []).length > 0,
			targets,
			chart,
			twilight: events
				? {
						sunset: hhmm(events.sunset),
						astroDusk: hhmm(events.astroDusk),
						astroDawn: hhmm(events.astroDawn),
						sunrise: hhmm(events.sunrise)
					}
				: null,
			moon,
			weather,
			weatherSummary,
			notes: obs.notes ?? '',
			images: imageList
		}
	};
}

// Dossier d'une cible : sa fiche, l'historique de ses observations, puis la fiche de chacune
export async function targetReport(target: any, options: ReportOptions) {
	const list = appState.observations
		.filter(o => (o.targets ?? []).some((row: any) => row.targetId === target.id))
		.sort((a, b) => String(a.start ?? '').localeCompare(String(b.start ?? '')));
	const observations = [];
	for (const obs of list) observations.push((await observationReport(obs, options)).observation);

	// Image de garde : l'image de référence si c'est un fichier local, sinon la favorite de la cible
	// dans l'observation la plus récente qui en a une
	let coverPath = '', coverCaption = '';
	if (target.imageRef && !/^https?:\/\//.test(target.imageRef)) {
		coverPath = target.imageRef;
		coverCaption = 'Image de référence';
	} else {
		for (const obs of [...list].reverse()) {
			const image = favoriteImage(obs, target.id);
			if (image && !image.missing && image.kind !== 'carte') {
				coverPath = image.path;
				coverCaption = `${imageTitle(image)} · ${formatDate(obs.start)}`;
				break;
			}
		}
	}

	const minutes = (obs: any, count: any) => ((Number(count) || 0) * (Number(obs.subExposure) || 0)) / 60;
	const integration = list.reduce((sum, obs) => sum + minutes(obs, obs.imgGood), 0);
	const total = list.reduce((sum, obs) => sum + minutes(obs, obs.imgTotal), 0);
	const locations = [...new Set(observations.map(o => o.location?.label).filter(Boolean))];

	return {
		options,
		footer: `All Night Long · dossier ${target.name} · ${formatDate(new Date().toISOString())}`,
		target: {
			name: target.name,
			usualName: target.usualName ?? '',
			type: target.type ?? '',
			constellation: target.constellation ?? '',
			designations: target.otherDesignations ?? '',
			magnitude: target.magnitude ?? '',
			surfBrightness: target.surfBrightness ?? '',
			size: target.size ?? '',
			ra: target.ra ?? '',
			dec: target.dec ?? '',
			notes: target.notes ?? '',
			coverPath,
			coverCaption
		},
		summary: {
			count: String(list.length),
			first: observations[0]?.date ?? '',
			last: observations.at(-1)?.date ?? '',
			integration: duration(integration),
			totalTime: duration(total),
			locations: locations.join(', ')
		},
		history: observations.map(o => ({
			date: o.date,
			location: o.location?.label ?? '',
			duration: o.duration,
			poses: o.acquisition.total ? `${o.acquisition.total}${o.acquisition.subExposure ? ` × ${o.acquisition.subExposure}` : ''}` : '',
			integration: o.acquisition.integration,
			bortle: o.bortle
		})),
		observations
	};
}

// Jour d'une observation (« AAAA-MM-JJ ») : celui de son début
const dayOf = (obs: any) => String(obs.start ?? '').slice(0, 10);

export function observationsInPeriod(from: string, to: string) {
	return appState.observations
		.filter(o => {
			const day = dayOf(o);
			return day && (!from || day >= from) && (!to || day <= to);
		})
		.sort((a, b) => String(a.start ?? '').localeCompare(String(b.start ?? '')));
}

// Titre d'une période : « Mars 2026 » pour un mois entier, « 2026 » pour une année entière
export function periodTitle(from: string, to: string) {
	if (from && to && from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01')) {
		const last = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)), 0)).getUTCDate();
		if (to.slice(8) === String(last)) return monthLabel(from.slice(0, 7));
	}
	if (from && to && from.slice(0, 4) === to.slice(0, 4) && from.endsWith('-01-01') && to.endsWith('-12-31')) return from.slice(0, 4);
	if (!from && !to) return 'Toutes les observations';
	return [from ? `du ${formatDate(from)}` : '', to ? `au ${formatDate(to)}` : ''].filter(Boolean).join(' ').replace(/^d/, 'D');
}

// Carnet d'une période : résumé, sommaire, puis la fiche de chaque observation
export async function periodReport(from: string, to: string, options: ReportOptions) {
	const list = observationsInPeriod(from, to);
	const observations = [];
	for (const obs of list) observations.push((await observationReport(obs, options)).observation);

	const minutes = (obs: any, count: any) => ((Number(count) || 0) * (Number(obs.subExposure) || 0)) / 60;
	const byTarget = new Map<number, { count: number; integration: number }>();
	for (const obs of list) {
		for (const row of obs.targets ?? []) {
			const entry = byTarget.get(row.targetId) ?? { count: 0, integration: 0 };
			entry.count += 1;
			entry.integration += minutes(obs, obs.imgGood);
			byTarget.set(row.targetId, entry);
		}
	}
	const title = periodTitle(from, to);
	const range = from && to ? `du ${formatDate(from)} au ${formatDate(to)}` : from ? `depuis le ${formatDate(from)}` : to ? `jusqu'au ${formatDate(to)}` : '';

	return {
		options,
		footer: `All Night Long · carnet ${title.charAt(0).toLowerCase()}${title.slice(1)} · ${formatDate(new Date().toISOString())}`,
		period: { title, range: title.toLowerCase() === range.toLowerCase() ? '' : range },
		summary: {
			nights: String(new Set(list.map(o => o.nightDate || dayOf(o))).size),
			count: String(list.length),
			targets: String(byTarget.size),
			integration: duration(list.reduce((sum, obs) => sum + minutes(obs, obs.imgGood), 0)),
			totalTime: duration(list.reduce((sum, obs) => sum + minutes(obs, obs.imgTotal), 0)),
			locations: [...new Set(observations.map(o => o.location?.label).filter(Boolean))].join(', ')
		},
		targetTable: [...byTarget.entries()]
			.map(([id, entry]) => ({ target: appState.targets.find(t => t.id === id), ...entry }))
			.filter(row => row.target)
			.sort((a, b) => b.integration - a.integration || a.target.name.localeCompare(b.target.name))
			.map(row => ({
				name: row.target.name,
				usualName: row.target.usualName ?? '',
				count: String(row.count),
				integration: duration(row.integration)
			})),
		observations
	};
}

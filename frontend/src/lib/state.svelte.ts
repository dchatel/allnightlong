// src/lib/state.svelte.ts
import { dev } from '$app/environment';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { ask, message, open } from '@tauri-apps/plugin-dialog';
import { convertFileSrc } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { runChecks } from '$lib/checks';
import { targetFromObject } from '$lib/catalog';
import { currentNightDate, type ForecastReading } from '$lib/planning';
import { slide, fade } from 'svelte/transition';
import { untrack } from 'svelte';

// En production, le port est annoncé par le backend à son démarrage
let apiUrl = dev ? "http://127.0.0.1:8000/api" : "";

export type AutoBackupFrequency = 'close' | 'daily' | 'weekly';
export type Settings = {
	imagesFolder: string;
	weatherMarginHours: number;
	fontScale: number;
	autoBackupEnabled: boolean;
	autoBackupFolder: string;
	autoBackupFrequency: AutoBackupFrequency;
	autoBackupKeep: number;
	// Planification : début de la nuit utile, distance minimale à la Lune (nouvelle, pleine)
	planTwilight: 'astro' | 'nautical';
	planMoonNew: number;
	planMoonFull: number;
	planTimeZone: 'local' | 'utc';
	planEventsMonths: number;
	// Visionneuse : annotations affichées à l'ouverture d'une image calée, nombre d'étiquettes
	viewerAnnotations: boolean;
	viewerDensity: ViewerDensity;
	// Lecture seule, remplis par le backend
	autoBackupLast?: string;
	autoBackupError?: string;
	databasePath?: string;
};
export type ViewerDensity = 'low' | 'normal' | 'high';
export type AutoBackupResult = { status: 'done' | 'skipped' | 'error'; detail?: string; path?: string };

// Taille du texte : un zoom de toute la fenêtre (texte, boutons, marges), comme Ctrl + molette.
// La dernière valeur est gardée en local pour l'appliquer dès l'ouverture, avant que le backend réponde.
export const FONT_SCALES = [90, 100, 115, 130];
const FONT_SCALE_KEY = 'allnightlong.fontScale';

export async function applyFontScale(percent: number) {
	try {
		await getCurrentWebview().setZoom(percent / 100);
	} catch {
		// Hors de Tauri (aperçu dans un navigateur)
		document.documentElement.style.setProperty('zoom', String(percent / 100));
	}
}

function rememberFontScale(percent: number) {
	localStorage.setItem(FONT_SCALE_KEY, String(percent));
	return applyFontScale(percent);
}

if (typeof window !== 'undefined') {
	const remembered = Number(localStorage.getItem(FONT_SCALE_KEY));
	if (FONT_SCALES.includes(remembered) && remembered !== 100) applyFontScale(remembered);
}

const BACKEND_TIMEOUT_MS = 60000;
const BACKEND_LOG_LINES = 15;

// Jeton unique à ce lancement, transmis au backend au démarrage
export const backendToken = Array.from(crypto.getRandomValues(new Uint8Array(32)))
	.map(byte => byte.toString(16).padStart(2, '0'))
	.join('');

// FastAPI renvoie { detail: "..." } ou, pour une donnée refusée, la liste des champs en cause
async function readApiError(res: Response) {
	const detail = (await res.json().catch(() => null))?.detail;
	if (Array.isArray(detail)) {
		return `Valeur invalide : ${detail.map(error => error.loc.at(-1)).join(', ')}`;
	}
	return detail || `Erreur du serveur (${res.status})`;
}

// Lève une erreur si la requête échoue : le code qui suit un appel peut se fier à la réponse
export async function apiFetch(path: string, init: RequestInit = {}) {
	const res = await fetch(`${apiUrl}${path}`, {
		...init,
		headers: { ...init.headers, Authorization: `Bearer ${backendToken}` }
	});
	if (!res.ok) throw new Error(await readApiError(res));
	return res;
}

// Préférence d'affichage gardée en local
function remembered<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(`allnightlong.${key}`);
		return raw === null ? fallback : (JSON.parse(raw) as T);
	} catch {
		return fallback;
	}
}

async function showApiError(title: string, err: unknown) {
	console.error(`${title}:`, err);
	// fetch lève une TypeError quand le serveur est injoignable
	const reason = err instanceof TypeError ? 'Le serveur local ne répond pas.' : (err as Error).message;
	await message(reason, { title, kind: 'error' });
}

export interface Location {
	id?: number;
	label: string;
	lat: number;
	lon: number;
	elevationM: number | null;
	bortle: number | null;
	notes: string;
	// Un lieu est un emplacement d'instrument : hauteur de l'instrument, hauteur minimale, horizon
	instrumentHeight: number;
	minAltitude: number | null;
	horizon: Horizon | null;
}

// Hauteur de l'horizon (°) degré par degré d'azimut (360 valeurs), et obstacle végétal ou non
export interface Horizon {
	alt: number[];
	veg: boolean[];
	source: string;
}

interface HorizonEditor {
	horizon: Horizon | null;
	lat: number;
	lon: number;
	instrumentHeight: number;
	minAltitude: number | null;
	label: string;
	onApply: (horizon: Horizon | null, minAltitude: number | null) => void;
}

// Hauteur de l'horizon dans une direction : dans astro.ts, sans dépendance vers cet état
export { horizonAt } from '$lib/astro';

interface LocationEditor {
	form: Location;
	// Appelé avec le lieu enregistré, par exemple pour le choisir dans le rapport ouvert
	onSaved?: (location: Location) => void;
}

interface TargetSheet {
	mode: 'view' | 'create';
	targetId?: number;
	form?: any;
	// Appelé avec la cible créée, par exemple pour la choisir dans la ligne du rapport
	onSaved?: (target: any) => void;
}

// Les poses (bon / pass / bad) sont celles du champ, dans l'observation : communes à ses cibles
export interface ObservationTarget {
	targetId: number | null;
	altitude: string;
	notes: string;
}

// Calage astrométrique d'une image (pixels FITS à partir de 1, première ligne en haut), en degrés
export interface ImageWcs {
	width: number;
	height: number;
	crval: number[];
	crpix: number[];
	cd: number[][];
	source: string;
	method: string;
}

// Ce que le calage dit de l'image, calculé par le backend
export interface WcsSummary {
	ra: number;
	dec: number;
	scale: number; // secondes d'arc par pixel
	widthDeg: number;
	heightDeg: number;
	rotation: number; // degrés, 0 = nord en haut, positif = sens des aiguilles d'une montre
	mirrored: boolean;
}

// Objet du catalogue OpenNGC présent sur une image calée (x, y : pixels, première ligne en haut)
export interface CatalogObject {
	id: string;
	name: string;
	designations: string[];
	commonNames: string[];
	type: string;
	hubble: string;
	constellation: string;
	ra: number;
	dec: number;
	majAx: number | null;
	minAx: number | null;
	posAng: number | null;
	magnitude: number | null;
	magnitudeBand: string;
	colorIndex: number | null;
	surfBrightness: number | null;
	x: number;
	y: number;
	centerInside: boolean;
	faint: boolean;
	// Déjà saisi comme cible
	targetId?: number;
}

export interface FieldContents {
	objects: CatalogObject[];
	targets: { id: number; x: number; y: number }[];
	credit: string;
}

// Archive complète : ce qu'elle contiendrait, ce qu'elle contient, et l'opération en cours
export interface ArchivePlan {
	images: number;
	imagesBytes: number;
	databaseBytes: number;
	missing: string[];
}

export interface ArchiveInfo {
	createdAt: string;
	appVersion: string;
	counts: { observations?: number; targets?: number; locations?: number };
	images: number;
	imagesBytes: number;
	missing: number;
}

export interface ArchiveJob {
	kind: 'export' | 'restore' | null;
	status: 'idle' | 'running' | 'done' | 'error';
	done?: number;
	total?: number;
	step?: string;
	error?: string;
	result?: Record<string, any>;
}

// 1 234 567 890 → « 1,2 Go »
export function formatBytes(bytes: number) {
	const units = ['octets', 'ko', 'Mo', 'Go'];
	let value = bytes, unit = 0;
	while (value >= 1000 && unit < units.length - 1) {
		value /= 1000;
		unit++;
	}
	return `${unit === 0 ? value : value.toFixed(value < 10 ? 1 : 0).replace('.', ',')} ${units[unit]}`;
}

export interface ObservationImage {
	id?: number;
	path: string;
	kind: string;
	software: string;
	palette: string;
	caption: string;
	// Favorite du champ entier (image sans cible)
	isFavorite: boolean;
	// Cibles visibles sur l'image ; aucune = champ entier
	targetIds: number[];
	// Cibles dont c'est la favorite (une favorite par cible)
	favoriteTargetIds: number[];
	missing?: boolean;
	wcs?: ImageWcs | null;
	wcsSummary?: WcsSummary | null;
}

export const IMAGE_KINDS: Record<string, string> = {
	'traitée': 'Traitée',
	'brute': 'Brute',
	'astrométrie': 'Astrométrie',
	'carte': 'Carte du ciel'
};

// Titre d'une image : logiciel et palette, sinon son type
export function imageTitle(image: ObservationImage) {
	return [image.software, image.palette].filter(Boolean).join(' · ') || IMAGE_KINDS[image.kind] || image.kind || 'Image';
}

// Vignette d'une observation.
// Vue depuis une cible : sa favorite, sinon sa première image, sinon la favorite du champ.
// Sinon : la favorite du champ, sinon celle de la première cible qui en a une, sinon la première image
// (une carte du ciel en dernier recours).
export function favoriteImage(obs: any, targetId: number | null = null): ObservationImage | null {
	const images: ObservationImage[] = obs?.images ?? [];
	const field = images.find(i => i.isFavorite);
	if (targetId != null) {
		const own = images.find(i => i.favoriteTargetIds?.includes(targetId)) ?? images.find(i => i.targetIds.includes(targetId));
		if (own) return own;
	}
	if (field) return field;
	for (const row of obs?.targets ?? []) {
		const favorite = images.find(i => i.favoriteTargetIds?.includes(row.targetId));
		if (favorite) return favorite;
	}
	return images.find(i => i.kind !== 'carte') ?? images[0] ?? null;
}

// Chemin local → adresse lisible par la fenêtre de l'application
export function imageSrc(path: string) {
	if (!path) return '';
	if (path.startsWith('http://') || path.startsWith('https://')) return path;
	try {
		return convertFileSrc(path);
	} catch {
		return path;
	}
}

export interface WeatherReading {
	time: string;
	cloudLow: number | null;
	cloudMid: number | null;
	cloudHigh: number | null;
	seeing: number | null;
	index1: number | null;
	index2: number | null;
	jetStream: number | null;
	temp: number | null;
	humidity: number | null;
	dewPoint: number | null;
	source: string;
	edited: boolean;
}

// Résumé d'une capture lu dans un FITS du Seestar (heures en TU)
export interface FitsSummary {
	start: string;
	end: string;
	startExact: boolean;
	object: string;
	filter: string;
	instrument: string;
	sensorTemp: number | null;
	exposure: number;
	frames: number | null;
	preview: string;
	// Calage de l'aperçu du Seestar (même cadrage que le FITS), s'il a pu être lu
	previewWcs: ImageWcs | null;
	previewWcsSummary: WcsSummary | null;
	targetIds: number[];
	locationId: number | null;
}

// Choix d'un FITS ; la fenêtre se rouvre dans le dossier du dernier FITS choisi (préférence de ce poste)
const FITS_DIR_KEY = 'allnightlong.lastFitsDir';

export async function pickFitsFile(title: string): Promise<string | null> {
	let lastDir: string | undefined;
	try { lastDir = localStorage.getItem(FITS_DIR_KEY) ?? undefined; } catch { /* stockage indisponible */ }
	const picked = await open({
		multiple: false,
		title,
		defaultPath: lastDir,
		filters: [{ name: 'FITS du Seestar', extensions: ['fit', 'fits', 'fts'] }]
	});
	if (typeof picked !== 'string') return null;
	try { localStorage.setItem(FITS_DIR_KEY, picked.replace(/[\\/][^\\/]*$/, '')); } catch { /* idem */ }
	return picked;
}

// 83.89 → "5h 35m 34s" ; -5.397 → "−5° 23′ 49″"
function sexagesimal(value: number) {
	const total = Math.round(Math.abs(value) * 3600);
	return [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
}
export function formatRa(deg: number) {
	const [h, m, s] = sexagesimal((((deg % 360) + 360) % 360) / 15);
	return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}
export function formatDec(deg: number) {
	const [d, m, s] = sexagesimal(deg);
	return `${deg < 0 ? '−' : '+'}${d}° ${String(m).padStart(2, '0')}′ ${String(s).padStart(2, '0')}″`;
}
const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');
export function formatWcsSummary(summary: WcsSummary) {
	const turn = Math.abs(summary.rotation) < 0.5
		? 'nord en haut'
		: `nord tourné de ${decimal(Math.abs(summary.rotation), 0)}° ${summary.rotation > 0 ? 'vers la droite' : 'vers la gauche'}`;
	return {
		center: `${formatRa(summary.ra)}  ${formatDec(summary.dec)}`,
		field: `${decimal(summary.widthDeg, 2)}° × ${decimal(summary.heightDeg, 2)}°`,
		scale: `${decimal(summary.scale, 2)}″ par pixel`,
		orientation: summary.mirrored ? `${turn}, image en miroir` : turn
	};
}

export function emptyObservationTarget(targetId: number | null = null): ObservationTarget {
	return { targetId, altitude: '', notes: '' };
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

// "2026-11-14 19:30" → "14/11/2026"
export function formatDate(datetime: string | null | undefined) {
	const [y, m, d] = (datetime ?? '').slice(0, 10).split('-');
	return d ? `${d}/${m}/${y}` : '';
}

// "2026-11-14 19:30" → "14/11/2026 19:30"
export function formatDateTime(datetime: string | null | undefined) {
	if (!datetime) return '';
	const time = datetime.slice(11, 16);
	return time ? `${formatDate(datetime)} ${time}` : formatDate(datetime);
}

export function monthLabel(key: string) {
	const [y, m] = key.split('-');
	const name = MONTHS[Number(m) - 1] ?? '';
	return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`;
}

// Coordonnées saisies en texte libreavant les lieux enregistrés : "50,5244 N / 2,6400 E"
export function parseLegacyCoords(text: string | null | undefined): { lat: number; lon: number } | null {
	const numbers = (text ?? '').match(/-?\d+[.,]\d+/g);
	if (!numbers || numbers.length < 2) return null;
	const [lat, lon] = numbers.map(n => Number(n.replace(',', '.')));
	if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
	return { lat, lon };
}

class AppState {
	isBackendReady = $state(false);
	// Motif affiché sur l'écran de démarrage quand le backend ne répond pas
	backendError = $state('');
	backendLog = $state<string[]>([]);
	backendStopped = false;

	// --- TABLES DE DONNÉES RÉACTIVES ---
	targets = $state<any[]>([]);
	observations = $state<any[]>([]);
	locations = $state<Location[]>([]);

	// Fenêtre de création / modification d'un lieu (null = fermée)
	locationEditor = $state<LocationEditor | null>(null);
	// Liste des lieux, et éditeur d'horizon en plein écran
	showLocations = $state(false);
	horizonEditor = $state<HorizonEditor | null>(null);

	// Fiche d'une cible ouverte par-dessus un rapport, en lecture ou en création (null = fermée)
	targetSheet = $state<TargetSheet | null>(null);

	// --- ÉTATS DE L'INTERFACE ---
	leftTab = $state<'targets' | 'observations' | 'tonight'>('targets');

	// --- PLANIFICATION (onglet « Cette nuit ») ---
	// Nuit (soir « AAAA-MM-JJ »), lieu et liste de cibles ; le lieu et les choix d'affichage sont retenus
	planNight = $state(currentNightDate());
	planLocationId = $state<number | null>(remembered('planLocationId', null));
	planList = $state<'toObserve' | 'all'>(remembered('planList', 'toObserve'));
	planSort = $state<'useful' | 'best' | 'name'>(remembered('planSort', 'useful'));
	planHideEmpty = $state<boolean>(remembered('planHideEmpty', false));
	// Cible d'où l'on vient (grille des prochaines nuits) : toujours affichée, dépliée et mise en évidence
	planFocusTargetId = $state<number | null>(null);
	// D'où vient la cible mise en avant (« depuis sa fiche », « depuis l'événement »)
	planFocusFrom = $state('depuis sa fiche');
	// Onglet Cette nuit : la nuit choisie, ou la liste des événements à venir ; types d'événements masqués
	planView = $state<'night' | 'upcoming'>('night');
	planHiddenEventTypes = $state<string[]>(remembered('planHiddenEventTypes', []));
	planEventsLayout = $state<'calendar' | 'list'>(remembered('planEventsLayout', 'calendar'));
	// Prévisions de nébulosité par lieu et par nuit (clé « lieu|nuit »), et leur état
	forecasts = $state<Record<string, ForecastReading[]>>({});
	forecastStatus = $state<Record<string, string>>({});
	searchQuery = $state('');
	targetSortDescending = $state(false);
	observationSearch = $state('');
	observationSortOldestFirst = $state(false);
	// Mois affiché dans l'onglet Observations ("AAAA-MM"), null = toutes
	observationMonth = $state<string | null>(null);
	selectedTargetId = $state<number | null>(null);
	isEditingTarget = $state(false); 
	activeObservationId = $state<number | null>(null);
	observationOpenedFromTargetId = $state<number | null>(null);
	isEditingObservation = $state(false);
	showMapModal = $state(false);
	// Image calée d'un rapport à superposer : la carte s'ouvre centrée sur elle, pas sur la cible
	mapOverlayImage = $state<{ image: ObservationImage; title: string } | null>(null);
	// Document PDF en préparation : fiche d'une observation, dossier d'une cible ou carnet d'une période
	// (dates « AAAA-MM-JJ », vides : sans limite)
	reportRequest = $state<
		{ kind: 'observation'; obs: any } | { kind: 'target'; target: any } | { kind: 'period'; from: string; to: string } | null
	>(null);
	// Partage d'une observation (image demandée, sinon la favorite)
	shareRequest = $state<{ obs: any; imagePath: string | null } | null>(null);
	// Tableau CSV en préparation : période (dates « AAAA-MM-JJ », vides : sans limite)
	csvRequest = $state<{ from: string; to: string } | null>(null);
	showSettings = $state(false);
	// ASTAP installé et prêt à caler (connu après une visite de Paramètres › Astrométrie ou un calage)
	astapReady = $state<boolean | null>(null);
	// Section à ouvrir dans les paramètres (« Paramètres › Astrométrie » depuis l'éditeur d'image)
	settingsSectionRequest = $state<string | null>(null);

	openSettings(section: string | null = null) {
		this.settingsSectionRequest = section;
		this.showSettings = true;
	}
	showChecks = $state(false);
	// Données à vérifier : signalements marqués « c'est normal », et tous les relevés météo
	dismissedChecks = $state<string[]>([]);
	allWeather = $state<(WeatherReading & { sessionId: number })[]>([]);
	settings = $state<Settings>({
		imagesFolder: '',
		weatherMarginHours: 1,
		fontScale: 100,
		autoBackupEnabled: false,
		autoBackupFolder: '',
		autoBackupFrequency: 'daily',
		autoBackupKeep: 10,
		planTwilight: 'astro',
		planMoonNew: 15,
		planMoonFull: 60,
		planTimeZone: 'local',
		planEventsMonths: 3,
		viewerAnnotations: true,
		viewerDensity: 'normal'
	});
	private closing = false;

	// Relevés météo par session, et état de leur récupération ("" = rien en cours)
	weatherBySession = $state<Record<number, WeatherReading[]>>({});
	weatherStatus = $state<Record<number, string>>({});

	// Clone de modification pour la cible active
	targetForm = $state<any>({ name: '' });
	// Clone de modification pour l'observation active
	observationForm = $state<any>({});

	constructor() {
	}

	// Lit la ligne "ALLNIGHTLONG_PORT=..." écrite par le backend sur stdout
	readBackendOutput(line: string) {
		const port = line.match(/^ALLNIGHTLONG_PORT=(\d+)/)?.[1];
		if (port) apiUrl = `http://127.0.0.1:${port}/api`;
		this.logBackendOutput(line);
	}

	logBackendOutput(line: string) {
		this.backendLog = [...this.backendLog, line.trimEnd()].slice(-BACKEND_LOG_LINES);
	}

	backendFailed(reason: string) {
		this.backendStopped = true;
		this.backendError = reason;
	}

	async waitForBackend() {
		const start = Date.now();
		let lastError = '';
		while (!this.isBackendReady && !this.backendStopped) {
			try {
				const res = apiUrl ? await apiFetch('/status') : null;
				if (res?.ok) {
					console.log("Backend is ready.");
					await Promise.all([this.loadTargets(), this.loadLocations(), this.loadObservations(), this.loadSettings(), this.loadChecksData()]);
					this.isBackendReady = true;
					// Sans await : l'app est utilisable pendant la copie
					this.autoBackupAtStartup();
					break;
				}
			} catch (e) {
				lastError = String(e);
			}
			// Le backend peut encore arriver : un antivirus retarde parfois son lancement
			if (Date.now() - start > BACKEND_TIMEOUT_MS) {
				this.backendError = `Le serveur local ne répond toujours pas. ${lastError}`;
			}
			await new Promise(resolve => setTimeout(resolve, 200));
		}
	}

	// --- ÉTATS DÉRIVÉS RÉACTIFS ---
	get filteredTargets() {
		const query = this.searchQuery.toLowerCase();
		const direction = this.targetSortDescending ? -1 : 1;
		return this.targets
			.filter(t =>
				t.name.toLowerCase().includes(query) ||
				(t.usualName && t.usualName.toLowerCase().includes(query)) ||
				(t.constellation && t.constellation.toLowerCase().includes(query))
			)
			// "numeric" range NGC 925 avant NGC 7000
			.sort((a, b) => direction * a.name.localeCompare(b.name, 'fr', { numeric: true }));
	}

	// Cibles triées par nom, pour les listes de choix
	get targetsByName() {
		return [...this.targets].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
	}

	targetName(id: number | null | undefined) {
		return this.targets.find(t => t.id === id)?.name ?? '';
	}

	observationTargetNames(obs: any) {
		return (obs?.targets ?? []).map((t: ObservationTarget) => this.targetName(t.targetId)).filter(Boolean).join(' + ');
	}

	// Les plus récentes d'abord
	get observationsByDate() {
		return [...this.observations].sort((a, b) => String(b.start).localeCompare(String(a.start)));
	}

	// Mois ayant des observations, avec leur nombre et les cibles vues
	get observationMonths() {
		const months = new Map<string, any[]>();
		for (const obs of this.observationsByDate) {
			const key = String(obs.start).slice(0, 7);
			months.set(key, [...(months.get(key) ?? []), obs]);
		}
		return [...months].map(([key, list]) => ({
			key,
			label: monthLabel(key),
			count: list.length,
			preview: [...new Set(list.flatMap(o => o.targets.map((t: ObservationTarget) => this.targetName(t.targetId))))].join(', ')
		}));
	}

	// Onglet Observations : mois choisi, recherche (cible, lieu, filtre, notes) et ordre
	get visibleObservations() {
		const query = this.observationSearch.toLowerCase().trim();
		const list = this.observationsByDate.filter(obs =>
			(!this.observationMonth || String(obs.start).startsWith(this.observationMonth)) &&
			(!query || [this.observationTargetNames(obs), this.locationText(obs), obs.filter, obs.notes, formatDate(obs.start)]
				.some(text => String(text ?? '').toLowerCase().includes(query)))
		);
		return this.observationSortOldestFirst ? list.reverse() : list;
	}

	// Lieu de la planification : celui choisi, sinon celui de la dernière observation, sinon le premier
	get planLocation(): Location | null {
		const chosen = this.locations.find(l => l.id === this.planLocationId);
		if (chosen) return chosen;
		const recent = this.observationsByDate.find(o => o.locationId != null && this.locations.some(l => l.id === o.locationId));
		return this.locations.find(l => l.id === recent?.locationId) ?? this.locations[0] ?? null;
	}

	setPlanPreference(key: 'planLocationId' | 'planList' | 'planSort' | 'planHideEmpty' | 'planHiddenEventTypes' | 'planEventsLayout', value: any) {
		(this as any)[key] = value;
		try { localStorage.setItem(`allnightlong.${key}`, JSON.stringify(value)); } catch { /* stockage indisponible */ }
	}

	// Nébulosité prévue pour la nuit (au-delà de 16 jours ou hors ligne : rien)
	// Clé « lieu|nuit » ; une autre clé pour une plage de plusieurs nuits (grille des prochaines nuits)
	// Appelée depuis des effets : les lectures ne sont pas suivies, pour qu'une erreur ne relance pas la requête en boucle
	async loadForecast(location: Location, nightDate: string, t0: number, t1: number, key = `${location.id}|${nightDate}`) {
		if (untrack(() => this.forecasts[key] || this.forecastStatus[key] === 'loading')) return;
		const stamp = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
		this.forecastStatus[key] = 'loading';
		try {
			const params = new URLSearchParams({ lat: String(location.lat), lon: String(location.lon), start: stamp(t0 - 3_600_000), end: stamp(t1 + 3_600_000) });
			const res = await apiFetch(`/forecast?${params}`);
			this.forecasts[key] = await res.json();
			this.forecastStatus[key] = '';
		} catch (err) {
			this.forecastStatus[key] = err instanceof TypeError ? 'Le serveur local ne répond pas.' : (err as Error).message;
		}
	}

	// Temps de pose retenu cumulé sur une cible (poses bonnes × durée), et nombre de nuits
	targetTotals(targetId: number) {
		let minutes = 0;
		const nights = new Set<string>();
		for (const obs of this.observations) {
			if (!(obs.targets ?? []).some((row: ObservationTarget) => row.targetId === targetId)) continue;
			minutes += ((Number(obs.imgGood) || 0) * (Number(obs.subExposure) || 0)) / 60;
			nights.add(obs.nightDate || String(obs.start ?? '').slice(0, 10));
		}
		return { minutes, nights: nights.size };
	}

	// Case ☆ « À observer », sans passer par la modification de la cible
	async toggleToObserve(target: any) {
		const value = !target.toObserve;
		try {
			await apiFetch(`/targets/${target.id}/to-observe`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ value })
			});
			const stored = this.targets.find(t => t.id === target.id);
			if (stored) stored.toObserve = value;
		} catch (err) {
			await showApiError('Cible non modifiée', err);
		}
	}

	get activeTarget() {
		return this.targets.find(t => t.id === this.selectedTargetId) || null;
	}

	get activeTargetObservations() {
		return this.observationsByDate.filter(o => o.targets.some((t: ObservationTarget) => t.targetId === this.selectedTargetId));
	}

	get activeObservation() {
		return this.observations.find(o => o.id === this.activeObservationId) || null;
	}

	showImageOnMap(image: ObservationImage, title: string) {
		this.mapOverlayImage = { image, title };
		this.showMapModal = true;
	}

	closeMap() {
		this.showMapModal = false;
		this.mapOverlayImage = null;
	}

	openReport(obs: any) {
		this.reportRequest = { kind: 'observation', obs };
	}

	openTargetReport(target: any) {
		this.reportRequest = { kind: 'target', target };
	}

	// Période proposée pour un export : le mois affiché dans l'onglet Observations, sinon l'année
	// de la dernière observation
	defaultPeriod() {
		let from = '', to = '';
		if (this.observationMonth) {
			const [y, m] = this.observationMonth.split('-').map(Number);
			from = `${this.observationMonth}-01`;
			to = `${this.observationMonth}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
		} else {
			const year = String(this.observationsByDate[0]?.start ?? '').slice(0, 4);
			if (year) [from, to] = [`${year}-01-01`, `${year}-12-31`];
		}
		return { from, to };
	}

	openPeriodReport() {
		this.reportRequest = { kind: 'period', ...this.defaultPeriod() };
	}

	openShare(obs: any, imagePath: string | null = null) {
		this.shareRequest = { obs, imagePath };
	}

	closeShare() {
		this.shareRequest = null;
	}

	// Image prête à poster, composée par le backend : renvoyée, ou enregistrée si savePath est donné
	async shareImage(body: Record<string, unknown>): Promise<Blob> {
		const res = await apiFetch('/share/image', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		return res.blob();
	}

	openCsvExport() {
		this.csvRequest = this.defaultPeriod();
	}

	closeCsvExport() {
		this.csvRequest = null;
	}

	async saveCsv(table: { path: string; columns: string[]; rows: unknown[][]; separator: string }) {
		await apiFetch('/export/csv', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(table)
		});
	}

	closeReport() {
		this.reportRequest = null;
	}

	// Document PDF compilé par le backend (Typst) : le fichier pour l'aperçu, ou enregistré dans path
	async reportPdf(kind: string, data: unknown): Promise<Blob> {
		const res = await apiFetch(`/report/${kind}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data })
		});
		return res.blob();
	}

	async saveReportPdf(kind: string, data: unknown, path: string) {
		await apiFetch(`/report/${kind}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ data, path })
		});
	}

	// --- APPELS API (COMMUNICATION AVEC LE PYTHON) ---

	// Toutes les fermetures passent ici : bouton ✕, Alt+F4, barre des tâches
	async closeApp() {
		if (this.closing) return;
		this.closing = true;

		if (this.isBackendReady) {
			const result = await this.runAutoBackup('closing');
			if (result?.status === 'error') {
				await message(`La sauvegarde automatique n'a pas pu se faire.

${result.detail}`, {
					title: 'Sauvegarde automatique',
					kind: 'warning'
				});
			}
		}

		try {
			await apiFetch('/shutdown', { method: 'POST' });
		} catch (err) {
			console.log("Déconnexion attendue lors du shutdown.");
		}

		await getCurrentWindow().destroy();
	}

	// --- SAUVEGARDE AUTOMATIQUE ---

	async runAutoBackup(moment: 'startup' | 'closing' | 'now', folder?: string, keep?: number): Promise<AutoBackupResult | null> {
		try {
			const res = await apiFetch('/backup/auto', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ moment, folder, keep })
			});
			const result: AutoBackupResult = await res.json();
			if (result.status !== 'skipped') await this.loadSettings();
			return result;
		} catch (err) {
			await showApiError('Sauvegarde automatique impossible', err);
			return null;
		}
	}

	private async autoBackupAtStartup() {
		const result = await this.runAutoBackup('startup');
		if (result?.status === 'error') {
			await message(
				`La sauvegarde automatique n'a pas pu se faire.

${result.detail}

Vous pouvez changer le dossier dans les réglages.`,
				{ title: 'Sauvegarde automatique', kind: 'warning' }
			);
		}
	}

	// --- PRÉ-REMPLISSAGE DEPUIS UN FITS ---

	// Calage d'une image à partir de son FITS d'origine (pas enregistré avant le rapport)
	async calibrateImage(imagePath: string, fitsPath: string): Promise<{ wcs: ImageWcs; wcsSummary: WcsSummary } | null> {
		try {
			const res = await apiFetch('/images/calibrate', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ imagePath, fitsPath })
			});
			return await res.json();
		} catch (err) {
			await showApiError('Calage impossible', err);
			return null;
		}
	}

	// Calage par ASTAP (image sans FITS) ; hint : cible de l'observation (degrés), pour chercher autour.
	// ASTAP absent : propose d'ouvrir Paramètres › Astrométrie. null : échec déjà signalé.
	async calibrateWithAstap(imagePath: string, hint: { ra: number; dec: number } | null): Promise<{ wcs: ImageWcs; wcsSummary: WcsSummary } | null> {
		try {
			const res = await apiFetch('/images/astap', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ imagePath, ra: hint?.ra ?? null, dec: hint?.dec ?? null })
			});
			this.astapReady = true;
			return await res.json();
		} catch (err) {
			const text = err instanceof Error ? err.message : '';
			if (text.startsWith("ASTAP n'est pas installé")) {
				this.astapReady = false;
				const go = await ask(
					"ASTAP n'est pas encore installé. Il s'installe depuis les paramètres, en un clic (environ 100 Mo à télécharger, une seule fois).",
					{ title: 'Caler avec ASTAP', kind: 'info', okLabel: 'Ouvrir Paramètres › Astrométrie', cancelLabel: 'Plus tard' }
				);
				if (go) this.openSettings('astrometry');
			} else {
				await showApiError('Calage par ASTAP impossible', err);
			}
			return null;
		}
	}

	// Objets du catalogue et cibles présents sur une image calée (null : erreur déjà signalée)
	async fieldObjects(wcs: ImageWcs): Promise<FieldContents | null> {
		try {
			const res = await apiFetch('/images/field', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ wcs })
			});
			return await res.json();
		} catch (err) {
			await showApiError('Objets du champ introuvables', err);
			return null;
		}
	}

	async readFits(path: string): Promise<FitsSummary | null> {
		try {
			const res = await apiFetch('/fits/read', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ path })
			});
			return await res.json();
		} catch (err) {
			await showApiError('Lecture du FITS impossible', err);
			return null;
		}
	}

	// --- DONNÉES À VÉRIFIER ---

	async loadChecksData() {
		try {
			const [dismissed, weather] = await Promise.all([apiFetch('/checks/dismissed'), apiFetch('/weather')]);
			this.dismissedChecks = await dismissed.json();
			this.allWeather = await weather.json();
		} catch (err) {
			console.warn('Données à vérifier non chargées :', err);
		}
	}

	get checks() {
		return runChecks({ observations: this.observations, targets: this.targets, locations: this.locations, weather: this.allWeather });
	}

	get openChecks() {
		return this.checks.filter(c => !this.dismissedChecks.includes(c.key));
	}

	async setCheckDismissed(key: string, dismissed: boolean) {
		try {
			const res = await apiFetch('/checks/dismissed', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ key, dismissed })
			});
			this.dismissedChecks = await res.json();
		} catch (err) {
			await showApiError('Enregistrement impossible', err);
		}
	}

	// Depuis l'écran des vérifications : le rapport s'ouvre, l'écran se ferme
	openObservationFromChecks(id: number) {
		this.showChecks = false;
		this.openObservation(id);
	}

	// --- RÉGLAGES ---

	async loadSettings() {
		try {
			const res = await apiFetch('/settings');
			this.settings = await res.json();
			await rememberFontScale(this.settings.fontScale);
		} catch (err) {
			await showApiError('Chargement des réglages impossible', err);
		}
	}

	async saveSettings(settings: Settings) {
		try {
			const res = await apiFetch('/settings', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(settings)
			});
			this.settings = await res.json();
			await rememberFontScale(this.settings.fontScale);
			this.showSettings = false;
			// Les chemins d'images ont pu changer de forme : on relit ce qui les affiche
			await Promise.all([this.loadTargets(), this.loadObservations()]);
		} catch (err) {
			await showApiError('Enregistrement des réglages impossible', err);
		}
	}

	// --- MÉTÉO ---

	async loadWeather(sessionId: number | null | undefined) {
		if (!sessionId || this.weatherBySession[sessionId]) return;
		try {
			const res = await apiFetch(`/sessions/${sessionId}/weather`);
			this.weatherBySession[sessionId] = await res.json();
		} catch (err) {
			console.warn('Météo non chargée :', err);
		}
	}

	// Récupération Open-Meteo, sans jamais bloquer ni interrompre la saisie : une erreur
	// (pas de connexion, pas de lieu) est seulement affichée sous les relevés.
	async fetchWeather(sessionId: number | null | undefined, refresh = false) {
		if (!sessionId) return;
		this.weatherStatus[sessionId] = 'loading';
		try {
			const res = await apiFetch(`/sessions/${sessionId}/weather/fetch?refresh=${refresh}`, { method: 'POST' });
			this.weatherBySession[sessionId] = await res.json();
			this.weatherStatus[sessionId] = '';
		} catch (err) {
			const reason = err instanceof TypeError ? 'Le serveur local ne répond pas.' : (err as Error).message;
			this.weatherStatus[sessionId] = `Météo non récupérée : ${reason}`;
		}
	}

	// Relevés modifiés dans la grille : remplacent ceux de la session
	async saveWeather(sessionId: number, readings: WeatherReading[]) {
		try {
			const res = await apiFetch(`/sessions/${sessionId}/weather/readings`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(readings)
			});
			this.weatherBySession[sessionId] = await res.json();
			return true;
		} catch (err) {
			await showApiError('Enregistrement de la météo impossible', err);
			return false;
		}
	}

	// Lignes au format meteoblue des notes → relevés (l'heure est rattachée à la nuit donnée)
	async parseMeteoblue(text: string, nightDate: string): Promise<WeatherReading[]> {
		try {
			const res = await apiFetch('/weather/parse-meteoblue', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ text, nightDate })
			});
			return await res.json();
		} catch (err) {
			await showApiError('Lecture de la ligne meteoblue impossible', err);
			return [];
		}
	}

	// --- ARCHIVE COMPLÈTE (base + images) ---
	// Créée ou restaurée en arrière-plan par le backend ; archiveJob suit l'avancement
	archiveJob = $state<ArchiveJob | null>(null);

	async archivePlan(): Promise<ArchivePlan | null> {
		try {
			return await (await apiFetch('/archive/plan')).json();
		} catch (err) {
			await showApiError('Archive impossible', err);
			return null;
		}
	}

	async inspectArchive(path: string): Promise<ArchiveInfo | null> {
		try {
			const res = await apiFetch('/archive/inspect', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ path })
			});
			return await res.json();
		} catch (err) {
			await showApiError('Archive illisible', err);
			return null;
		}
	}

	// Lance l'opération puis attend sa fin ; null si elle n'a pas pu démarrer (erreur déjà signalée)
	private async runArchiveJob(endpoint: string, body: object, errorTitle: string): Promise<ArchiveJob | null> {
		try {
			const res = await apiFetch(endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body)
			});
			this.archiveJob = await res.json();
		} catch (err) {
			await showApiError(errorTitle, err);
			return null;
		}
		while (this.archiveJob?.status === 'running') {
			await new Promise(resolve => setTimeout(resolve, 300));
			try {
				this.archiveJob = await (await apiFetch('/archive/job')).json();
			} catch {
				// Réponse manquée : on réessaie au tour suivant
			}
		}
		return this.archiveJob;
	}

	async exportArchive(path: string) {
		let appVersion = '';
		try {
			appVersion = await getVersion();
		} catch {
			// Hors de Tauri (développement dans un navigateur)
		}
		return this.runArchiveJob('/archive/export', { path, appVersion }, 'Archive impossible');
	}

	// La base est remplacée : tout est relu, réglages compris
	async restoreArchive(path: string, imagesFolder: string) {
		const job = await this.runArchiveJob('/archive/restore', { path, imagesFolder }, 'Restauration impossible');
		if (job?.status === 'done') {
			this.activeObservationId = null;
			this.selectedTargetId = null;
			await Promise.all([this.loadTargets(), this.loadLocations(), this.loadObservations(), this.loadSettings(), this.loadChecksData()]);
		}
		return job;
	}

	async loadTargets() {
		try {
			const res = await apiFetch('/targets');
			this.targets = await res.json();
			
			// Sélectionner automatiquement le premier élément s'il y en a un
			if (this.targets.length > 0 && this.selectedTargetId === null) {
				this.selectTarget((this.filteredTargets[0] ?? this.targets[0]).id);
			}
		} catch (err) {
			await showApiError('Chargement des cibles impossible', err);
		}
	}

	// --- FICHE CIBLE PAR-DESSUS UN RAPPORT ---

	openTargetSheet(targetId: number) {
		this.targetSheet = { mode: 'view', targetId };
	}

	// prefill : fiche pré-remplie (objet du catalogue), à relire avant de créer la cible
	openTargetCreator(onSaved?: (target: any) => void, prefill: Record<string, string> = {}) {
		this.targetSheet = {
			mode: 'create',
			form: {
				name: '', usualName: '', constellation: '', otherDesignations: '', type: '', group: '',
				magnitude: '', colorIndex: '', surfBrightness: '', size: '', ra: '', dec: '', imageRef: '', notes: '',
				...prefill
			},
			onSaved
		};
	}

	closeTargetSheet() {
		this.targetSheet = null;
	}

	async createTargetFromSheet() {
		const sheet = this.targetSheet;
		if (!sheet?.form) return;
		const form = $state.snapshot(sheet.form);
		if (!form.name.trim()) {
			await message('Indiquez au moins le nom de la cible.', { title: 'Nom manquant', kind: 'warning' });
			return;
		}
		try {
			const res = await apiFetch('/targets', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ ...form, name: form.name.trim() })
			});
			const saved = await res.json();
			this.targets.push(saved);
			sheet.onSaved?.(saved);
			this.targetSheet = null;
		} catch (err) {
			await showApiError('Création de la cible impossible', err);
		}
	}

	// Quitte le rapport pour la fiche complète, dans l'onglet Cibles
	showTargetInTargetsTab(targetId: number) {
		this.targetSheet = null;
		this.leftTab = 'targets';
		this.selectTarget(targetId);
	}

	// --- LIEUX ---

	async loadLocations() {
		try {
			const res = await apiFetch('/locations');
			this.locations = await res.json();
		} catch (err) {
			await showApiError('Chargement des lieux impossible', err);
		}
	}

	locationById(id: number | null | undefined) {
		return id == null ? null : this.locations.find(l => l.id === id) ?? null;
	}

	// Libellé du lieu enregistré, sinon l'ancienne saisie en texte libre
	locationText(obs: any) {
		return this.locationById(obs?.locationId)?.label || obs?.legacyLocation || '';
	}

	// Lieu proposé pour un nouveau rapport : celui du rapport le plus récent qui en a un
	get defaultLocationId() {
		const latest = this.observationsByDate.find(o => this.locationById(o.locationId));
		return latest?.locationId ?? (this.locations.length === 1 ? this.locations[0].id : null);
	}

	openLocationEditor(location: Partial<Location> = {}, onSaved?: (location: Location) => void) {
		this.locationEditor = {
			form: { label: '', lat: NaN, lon: NaN, elevationM: null, bortle: null, notes: '', instrumentHeight: 1, minAltitude: null, horizon: null, ...location },
			onSaved
		};
	}

	closeLocationEditor() {
		this.locationEditor = null;
	}

	async saveLocation(location: Location) {
		try {
			const res = await apiFetch('/locations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(location)
			});
			const saved: Location = await res.json();
			const others = this.locations.filter(l => l.id !== saved.id);
			this.locations = [...others, saved].sort((a, b) => a.label.localeCompare(b.label, 'fr'));
			this.locationEditor?.onSaved?.(saved);
			this.locationEditor = null;
		} catch (err) {
			await showApiError('Enregistrement du lieu impossible', err);
		}
	}

	// Horizon calculé depuis le LiDAR HD de l'IGN (quelques secondes ; France uniquement)
	async lidarHorizon(lat: number, lon: number, instrumentHeight: number): Promise<Horizon | null> {
		try {
			const res = await apiFetch('/geo/lidar-horizon', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ lat, lon, instrumentHeight })
			});
			return await res.json();
		} catch (err) {
			await showApiError('Calcul de l’horizon impossible', err);
			return null;
		}
	}

	// Services en ligne (adresse, recherche, altitude), appelés via le backend.
	// Une panne réseau ne doit jamais bloquer la saisie : l'appelant reçoit null.
	async geo(path: string, params: Record<string, string | number>) {
		try {
			const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
			const res = await apiFetch(`/geo/${path}?${query}`);
			return await res.json();
		} catch (err) {
			console.warn(`Service en ligne indisponible (${path}) :`, err);
			return null;
		}
	}

	async loadObservations() {
		try {
			const res = await apiFetch('/observations');
			this.observations = await res.json();
		} catch (err) {
			await showApiError('Chargement des observations impossible', err);
		}
	}

	async selectTarget(id: number) {
		this.selectedTargetId = id;
		this.isEditingTarget = false;
		this.closeObservation();
	}

	// Après le choix d'un objet du catalogue sur une cible existante : les champs déjà remplis
	// qui diffèrent du catalogue (gardés tels quels, « Tout remplacer » les reprend)
	catalogDiff = $state<{ fields: Record<string, string>; keys: string[] } | null>(null);

	get isNewTarget() {
		return !!this.targetForm?.id && this.targetForm.id > 1000000000;
	}

	// Choix d'une suggestion du catalogue dans la désignation principale
	pickCatalogObject(obj: CatalogObject & { targetId: number | null }) {
		if (obj.targetId != null && obj.targetId !== this.targetForm.id && this.isNewTarget) {
			// L'objet est déjà une cible : on ouvre sa fiche plutôt que d'en créer un double
			this.cancelEditTarget();
			this.selectTarget(obj.targetId);
			return;
		}
		const fields = targetFromObject(obj);
		if (this.isNewTarget) {
			Object.assign(this.targetForm, fields);
			this.catalogDiff = null;
			return;
		}
		const keys: string[] = [];
		for (const [key, value] of Object.entries(fields)) {
			const current = String(this.targetForm[key] ?? '').trim();
			if (key === 'name' || !current) this.targetForm[key] = value;
			else if (current !== value.trim()) keys.push(key);
		}
		this.catalogDiff = keys.length ? { fields, keys } : null;
	}

	replaceAllFromCatalog() {
		if (!this.catalogDiff) return;
		Object.assign(this.targetForm, this.catalogDiff.fields);
		this.catalogDiff = null;
	}

	startEditTarget() {
		this.catalogDiff = null;
		if (this.activeTarget) {
			this.targetForm = { ...this.activeTarget };
			this.isEditingTarget = true;
		}
	}

	async saveTarget() {
		this.catalogDiff = null;
		try {
			// On clone l'objet pour ne pas modifier l'original en cours de route
			const targetToSave = { ...this.targetForm };
			const wasNewTarget = targetToSave.id && targetToSave.id > 1000000000;
			const tempId = targetToSave.id;

			// Si l'ID est un timestamp temporaire (> 1000000000), on le supprime.
			// SQLite comprendra qu'il s'agit d'une création et va auto-incrémenter l'ID.
			if (wasNewTarget) {
				delete targetToSave.id;
			}

			const res = await apiFetch('/targets', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(targetToSave)
			});
			const savedTarget = await res.json();

			// On fusionne le résultat du serveur dans le tableau local, sans recharger
			// toute la base : on vient de faire la modif, on sait ce qu'il y a dedans.
			if (wasNewTarget) {
				// Remplace l'entrée temporaire (ID timestamp) par la vraie entrée SQLite
				const idx = this.targets.findIndex(t => t.id === tempId);
				if (idx !== -1) {
					this.targets[idx] = savedTarget;
				} else {
					this.targets.push(savedTarget);
				}
			} else {
				const idx = this.targets.findIndex(t => t.id === savedTarget.id);
				if (idx !== -1) {
					this.targets[idx] = savedTarget;
				}
			}

			this.selectedTargetId = savedTarget.id;
			this.isEditingTarget = false;
		} catch (err) {
			await showApiError('Enregistrement impossible', err);
		}
	}

	async deleteTarget() {
		if (!this.selectedTargetId) return;
		const confirmDelete = confirm("Supprimer définitivement cet objet céleste et toutes ses observations ?");
		if (confirmDelete) {
			try {
				await apiFetch(`/targets/${this.selectedTargetId}`, { method: 'DELETE' });
				this.selectedTargetId = null;
				await Promise.all([this.loadTargets(), this.loadObservations()]);
			} catch (err) {
				await showApiError('Suppression impossible', err);
			}
		}
	}

	createNewTarget() {
		const newId = Date.now(); // Génère un ID temporaire unique (ex: 1781234567890)
		const newTarget = {
			id: newId,
			name: 'Nouvelle Cible',
			usualName: '',
			constellation: 'Ori',
			otherDesignations: '',
			type: '',
			group: '',
			magnitude: '',
			colorIndex: '',
			surfBrightness: '',
			size: '',
			ra: '',
			dec: '',
			imageRef: ''
		};
		
		// On l'ajoute temporairement en mémoire et on l'active
		this.targets.push(newTarget);
		this.selectTarget(newId);
		this.startEditTarget(); // Ouvre directement le formulaire d'édition
	}

	cancelEditTarget() {
		this.isEditingTarget = false;
		this.catalogDiff = null;

		// Si on annule la création d'un TOUT NOUVEL objet (ID temporaire),
		// on le retire de la mémoire pour éviter les fantômes.
		if (this.selectedTargetId && this.selectedTargetId > 1000000000) {
			this.targets = this.targets.filter(t => t.id !== this.selectedTargetId);
			if (this.targets.length > 0) {
				this.selectTarget((this.filteredTargets[0] ?? this.targets[0]).id);
			} else {
				this.selectedTargetId = null;
			}
		}
		// Sinon (simple modification) : rien à faire. targetForm n'est jamais lu
		// hors édition, donc l'original (target) redevient automatiquement
		// la source affichée — pas de resynchronisation manuelle nécessaire.
	}

	// La modal est ouverte dès qu'une observation est active
	get isObservationModalOpen() {
		return this.activeObservationId !== null;
	}

	// fromTargetId : rapport ouvert depuis cette cible, sa galerie s'ouvre filtrée sur elle
	openObservation(id: number, fromTargetId: number | null = null) {
		this.observationOpenedFromTargetId = fromTargetId;
		this.activeObservationId = id;
		this.isEditingObservation = false;
		this.loadWeather(this.activeObservation?.sessionId);
	}

	closeObservation() {
		// Si on ferme sans sauvegarder la création d'une TOUTE NOUVELLE observation
		// (ID temporaire), on la retire de la mémoire pour éviter les fantômes —
		// même logique que pour les cibles.
		if (this.activeObservationId && this.activeObservationId > 1000000000) {
			this.observations = this.observations.filter(o => o.id !== this.activeObservationId);
		}
		this.activeObservationId = null;
		this.isEditingObservation = false;
	}

	startEditObservation() {
		if (this.activeObservation) {
			// Copie profonde : le tableau des cibles est modifié ligne par ligne
			this.observationForm = $state.snapshot(this.activeObservation);
			this.isEditingObservation = true;
		}
	}

	cancelEditObservation() {
		this.isEditingObservation = false;

		// Si on annule la création d'une TOUTE NOUVELLE observation (ID temporaire),
		// on ferme carrément la modal — il n'y a rien à montrer en lecture.
		if (this.activeObservationId && this.activeObservationId > 1000000000) {
			this.closeObservation();
		}
		// Sinon (simple modification) : rien à faire de plus, observationForm n'est
		// jamais lu hors édition, l'original redevient la source affichée.
	}

	// Depuis une fiche cible, le rapport part avec cette cible ; depuis l'onglet Observations, sans cible
	async createNewObservation(targetId: number | null = this.leftTab === 'targets' ? this.selectedTargetId : null) {
		const newId = Date.now(); // ID temporaire, comme pour createNewTarget
		const newObs = {
			id: newId,
			start: '',
			end: '',
			locationId: this.defaultLocationId,
			bortle: null,
			instrument: '',
			sensor: 'Seestar S50 (IMX462)',
			filter: 'IRCUT',
			sensorTemp: '',
			subExposure: '10',
			imgTotal: 0,
			imgGood: 0,
			imgPass: 0,
			imgBad: 0,
			notes: '',
			images: [],
legacyLocation: '',
			targets: targetId ? [emptyObservationTarget(targetId)] : []
		};

		// On l'ajoute temporairement en mémoire et on ouvre directement l'édition,
		// exactement comme createNewTarget — rien n'est envoyé au serveur tant que
		// l'utilisateur n'a pas cliqué "Enregistrer".
		this.observations.push(newObs);
		this.openObservation(newId);
		this.startEditObservation();
	}

	async saveObservation() {
		try {
			const obsToSave = $state.snapshot(this.observationForm);
			// Lignes ajoutées mais sans cible choisie : ignorées plutôt que refusées
			obsToSave.targets = obsToSave.targets.filter((t: ObservationTarget) => t.targetId);
			// Un champ numérique vidé vaut null : compté comme 0
			for (const key of ['imgTotal', 'imgGood', 'imgPass', 'imgBad']) obsToSave[key] = Number(obsToSave[key]) || 0;
			const wasNewObs = obsToSave.id && obsToSave.id > 1000000000;
			const tempId = obsToSave.id;

			if (wasNewObs) {
				delete obsToSave.id;
			}

			const res = await apiFetch('/observations', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(obsToSave)
			});
			const savedObs = await res.json();

			if (wasNewObs) {
				const idx = this.observations.findIndex(o => o.id === tempId);
				if (idx !== -1) {
					this.observations[idx] = savedObs;
				} else {
					this.observations.push(savedObs);
				}
			} else {
				const idx = this.observations.findIndex(o => o.id === savedObs.id);
				if (idx !== -1) {
					this.observations[idx] = savedObs;
				}
			}

			this.activeObservationId = savedObs.id;
			this.isEditingObservation = false;
			// Météo du créneau : seules les heures manquantes sont demandées, en arrière-plan
			this.fetchWeather(savedObs.sessionId);
		} catch (err) {
			await showApiError('Enregistrement impossible', err);
		}
	}

	async deleteObservation() {
		if (!this.activeObservationId) return;
		const confirmDelete = confirm("Supprimer définitivement ce rapport d'observation ?");
		if (confirmDelete) {
			try {
				await apiFetch(`/observations/${this.activeObservationId}`, { method: 'DELETE' });
				this.observations = this.observations.filter(o => o.id !== this.activeObservationId);
				this.activeObservationId = null;
				this.isEditingObservation = false;
			} catch (err) {
				await showApiError('Suppression impossible', err);
			}
		}
	}
}

// Export singleton
export const appState = new AppState();
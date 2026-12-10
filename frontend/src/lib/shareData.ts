import { appState, formatDate, type ObservationImage } from '$lib/state.svelte';
import { moonIllumination, utcDate } from '$lib/astro';

// Partage d'une observation : détails d'acquisition à copier (texte simple, Markdown, légende
// Instagram) et ligne discrète de l'image prête à poster.

export interface ShareTextOptions {
	showLocation: boolean;
	withNotes: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

function duration(minutes: number) {
	if (!(minutes > 0)) return '';
	const m = Math.round(minutes);
	return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)}`;
}

// « Nébuleuse d'Orion » → « NebuleuseDOrion » (sans accents ni signes : un hashtag n'en supporte pas)
function hashtag(text: string) {
	const words = text
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean);
	return words.length ? `#${words.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('')}` : '';
}

function facts(obs: any, options: ShareTextOptions) {
	const targets = (obs.targets ?? [])
		.map((row: any) => appState.targets.find(t => t.id === row.targetId))
		.filter(Boolean);
	const location = appState.locationById(obs.locationId);
	const bortleValue = obs.bortle ?? location?.bortle ?? null;
	const start = obs.start?.length > 10 ? utcDate(obs.start).getTime() : null;
	const end = obs.end?.length > 10 ? utcDate(obs.end).getTime() : null;
	const middle = start != null && end != null && end > start ? new Date((start + end) / 2) : start != null ? new Date(start) : null;
	const sub = Number(obs.subExposure) || 0;
	const good = Number(obs.imgGood) || 0;
	const total = Number(obs.imgTotal) || 0;
	const images: ObservationImage[] = obs.images ?? [];
	const processing = [...new Set(images
		.filter(i => i.kind !== 'carte' && (i.software || i.palette))
		.map(i => (i.software && i.palette ? `${i.software} (${i.palette})` : i.software || i.palette)))];

	return {
		targets,
		title: targets.map((t: any) => (t.usualName ? `${t.name} – ${t.usualName}` : t.name)).join(' · ') || 'Observation',
		names: targets.map((t: any) => t.name).join(' · '),
		date: formatDate(obs.start),
		place: [options.showLocation ? location?.label ?? obs.legacyLocation ?? '' : '', bortleValue != null ? `Bortle ${String(bortleValue).replace('.', ',')}` : '']
			.filter(Boolean),
		moon: middle ? `Lune ${Math.round(moonIllumination(middle))} %` : '',
		equipment: [
			obs.instrument ? `Instrument : ${obs.instrument}` : '',
			obs.sensor ? `Capteur : ${obs.sensor}` : '',
			obs.filter ? `Filtre : ${obs.filter}` : ''
		].filter(Boolean),
		instrument: obs.instrument ?? '',
		poses: good && sub
			? `${good} × ${sub} s retenues${total > good ? ` sur ${total}` : ''}`
			: total && sub ? `${total} × ${sub} s` : '',
		integration: duration((good * sub) / 60),
		processing: processing.join(', '),
		notes: options.withNotes ? String(obs.notes ?? '').trim() : ''
	};
}

// « Jardin (Bortle 5), Lune 12 % » ou « Bortle 5, Lune 12 % » sans le lieu
function placeLine(f: ReturnType<typeof facts>) {
	const [first, ...rest] = f.place;
	const where = rest.length ? `${first} (${rest.join(', ')})` : first ?? '';
	return [f.date, where, f.moon].filter(Boolean).join(', ');
}

export function shareTexts(obs: any, options: ShareTextOptions) {
	const f = facts(obs, options);
	const posesLine = [f.poses ? `Poses : ${f.poses}` : '', f.integration ? `intégration ${f.integration}` : ''].filter(Boolean).join(' → ');

	const plain = [
		f.title,
		placeLine(f),
		f.equipment.join(' · '),
		posesLine,
		f.processing ? `Traitement : ${f.processing}` : '',
		f.notes ? `\n${f.notes}` : ''
	].filter(Boolean).join('\n');

	const item = (label: string, value: string) => (value ? `* **${label} :** ${value}` : '');
	const markdown = [
		`**${f.title}**`,
		'',
		item('Date', f.date),
		item('Lieu', f.place.join(', ')),
		item('Lune', f.moon.replace('Lune ', '')),
		item('Instrument', obs.instrument ?? ''),
		item('Capteur', obs.sensor ?? ''),
		item('Filtre', obs.filter ?? ''),
		item('Poses', f.poses),
		item('Intégration', f.integration),
		item('Traitement', f.processing),
		f.notes ? `\n${f.notes}` : ''
	].filter((line, i) => i < 2 || line).join('\n');

	const tags = [
		...f.targets.flatMap((t: any) => [hashtag(t.name), t.usualName ? hashtag(t.usualName) : '']),
		f.instrument ? hashtag(f.instrument) : '',
		'#astrophotographie', '#astrophotography', '#astrophoto', '#astronomy', '#deepsky'
	].filter(Boolean);
	const instagram = [
		f.title,
		[f.date, f.integration ? `${f.integration} d'intégration` : '', f.instrument].filter(Boolean).join(' · '),
		f.notes ? `\n${f.notes}` : '',
		'',
		[...new Set(tags)].join(' ')
	].join('\n').replace(/\n{3,}/g, '\n\n');

	return { plain, markdown, instagram };
}

// Ligne discrète de l'image : cibles, date, intégration
export function imageCaption(obs: any) {
	const f = facts(obs, { showLocation: false, withNotes: false });
	return [f.names, f.date, f.integration].filter(Boolean).join(' · ');
}

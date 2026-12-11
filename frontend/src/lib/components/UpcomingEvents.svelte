<script lang="ts">
	import { appState, type Location } from '$lib/state.svelte';
	import { cachedEvents, EVENT_TYPES, nightAfterMonths, type EventType, type SkyEvent } from '$lib/events';
	import { currentNightDate, isClear, nightFrame, planTime, shiftNight } from '$lib/planning';

	// Vue « À venir » de l'onglet Cette nuit : les événements des prochains mois, groupés par semaine,
	// avec la prévision de nébulosité pour les 16 premiers jours. Un clic ouvre la nuit.
	let { location }: { location: Location } = $props();

	const FORECAST_NIGHTS = 16;
	let first = $derived(currentNightDate());
	let last = $derived(nightAfterMonths(first, appState.settings.planEventsMonths));
	let darkLimit = $derived(appState.settings.planTwilight === 'nautical' ? -12 : -18);
	let utc = $derived(appState.settings.planTimeZone === 'utc');
	const hm = (t: number) => planTime(t, utc);

	// Calcul (jusqu'à ~1 s pour une année) après l'affichage de « Calcul… »
	let events = $state<SkyEvent[] | null>(null);
	$effect(() => {
		const args = [location, first, last, darkLimit] as const;
		events = null;
		const timer = setTimeout(() => (events = cachedEvents(...args)), 30);
		return () => clearTimeout(timer);
	});

	// Prévision des 16 prochaines nuits, en une requête
	let range = $derived.by(() => {
		const start = nightFrame(first, location, 15 * 60_000).t0;
		const end = nightFrame(shiftNight(first, FORECAST_NIGHTS - 1), location, 15 * 60_000).t1;
		return { start, end, key: `${location.id}|events|${first}` };
	});
	$effect(() => {
		appState.loadForecast(location, first, range.start, range.end, range.key);
	});
	let byHour = $derived(new Map((appState.forecasts[range.key] ?? []).map(r => [r.time, r])));
	const hourKey = (t: number) => `${new Date(t).toISOString().slice(0, 13).replace('T', ' ')}:00`;

	// Ciel prévu autour d'un événement (± 1 h), ou nuits dégagées d'une période sans Lune
	function weather(e: SkyEvent): string {
		if (e.type === 'moonPhase' || byHour.size === 0) return '';
		if (e.type === 'moonFree' && e.end) {
			let clear = 0, known = 0;
			for (let night = e.nightDate; night <= (e.endNight ?? e.nightDate); night = shiftNight(night, 1)) {
				const frame = nightFrame(night, location, 60 * 60_000);
				const hours = frame.times.map(t => isClear(byHour.get(hourKey(t)))).filter(v => v !== null);
				if (!hours.length) continue;
				known++;
				if (hours.filter(Boolean).length >= hours.length / 2) clear++;
			}
			return known ? `☀ ${clear} nuit${clear > 1 ? 's' : ''} dégagée${clear > 1 ? 's' : ''} sur ${known} prévue${known > 1 ? 's' : ''}` : '';
		}
		const around = [-60, 0, 60].map(m => isClear(byHour.get(hourKey(e.time + m * 60_000)))).filter(v => v !== null);
		if (!around.length) return '';
		const clear = around.filter(Boolean).length;
		return clear === around.length ? '☀ dégagé prévu' : clear === 0 ? '☁ couvert prévu' : '⛅ en partie couvert';
	}

	let hidden = $derived(new Set(appState.planHiddenEventTypes));
	let counts = $derived.by(() => {
		const c: Record<string, number> = {};
		for (const e of events ?? []) c[e.type] = (c[e.type] ?? 0) + 1;
		return c;
	});
	function toggleType(key: EventType) {
		const next = hidden.has(key) ? appState.planHiddenEventTypes.filter(k => k !== key) : [...appState.planHiddenEventTypes, key];
		appState.setPlanPreference('planHiddenEventTypes', next);
	}

	// Semaines commençant le lundi
	const weekFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });
	const dayFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
	const dayFormatUtc = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
	const day = (t: number) => (utc ? dayFormatUtc : dayFormat).format(new Date(t)).replace(/\./g, '');
	function weekOf(nightDate: string) {
		const d = new Date(`${nightDate}T12:00:00`);
		d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
		return d;
	}
	let weeks = $derived.by(() => {
		const groups: { key: string; label: string; items: SkyEvent[] }[] = [];
		for (const e of (events ?? []).filter(e => !hidden.has(e.type))) {
			const monday = weekOf(e.nightDate);
			const key = monday.toDateString();
			let group = groups[groups.length - 1];
			if (!group || group.key !== key) {
				group = { key, label: `Semaine du ${weekFormat.format(monday)}`, items: [] };
				groups.push(group);
			}
			group.items.push(e);
		}
		return groups;
	});

	function open(e: SkyEvent) {
		appState.planNight = e.nightDate;
		appState.planView = 'night';
	}
</script>

<div class="flex flex-col min-h-0 flex-1">
	<!-- Types d'événements affichés -->
	<div class="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-surface-300 mb-3" role="group" aria-label="Types d'événements affichés">
		{#each EVENT_TYPES as type (type.key)}
			<label class="flex items-center gap-1.5 cursor-pointer select-none">
				<input type="checkbox" checked={!hidden.has(type.key)} onchange={() => toggleType(type.key)} />
				<span>{type.icon} {type.label}</span>
				<span class="text-surface-500">({counts[type.key] ?? 0})</span>
			</label>
		{/each}
	</div>

	{#if events === null}
		<p class="text-sm text-surface-400">Calcul des événements…</p>
	{:else}
		<div class="flex-1 min-h-0 overflow-y-auto pr-1 space-y-4">
			{#each weeks as week (week.key)}
				<section>
					<h3 class="text-[11px] uppercase font-bold tracking-widest text-surface-400 border-b border-[#2a2a2d] pb-1 mb-1">{week.label}</h3>
					<div class="divide-y divide-[#2a2a2d]/60">
						{#each week.items as e (e.id)}
							{@const sky = weather(e)}
							<button type="button" onclick={() => open(e)} class="event-row w-full text-left grid gap-3 py-1.5 px-2 rounded"
								title="Ouvrir la nuit dans Cette nuit">
								<span class="text-base leading-5 text-center">{e.icon}</span>
								<span class="text-xs text-surface-300 leading-5 whitespace-nowrap">
									{day(e.time)}{e.type !== 'moonFree' ? ` · ${hm(e.time)}` : ''}
								</span>
								<span class="min-w-0">
									<span class="block text-sm text-white">
										<b>{e.title}</b>
										{#if e.type === 'moonFree' && e.end}<span class="text-surface-300"> jusqu'au {day(e.end)}</span>{/if}
										{#if e.verdict}<span class="ml-1 text-xs text-surface-200">— {e.verdict}</span>{/if}
									</span>
									{#if e.detail}<span class="block text-[11px] text-surface-400">{e.detail}</span>{/if}
								</span>
								<span class="text-[11px] text-surface-300 leading-5 whitespace-nowrap text-right">{sky}</span>
							</button>
						{/each}
					</div>
				</section>
			{:else}
				<p class="text-sm text-surface-400">Aucun événement à afficher : cochez des types ci-dessus.</p>
			{/each}
			<p class="text-[11px] text-surface-500 pt-2">
				Calculé pour {location.label}, du {day(Date.parse(`${first}T12:00:00`))} au {day(Date.parse(`${last}T12:00:00`))}
				({utc ? 'heures TU' : 'heures locales'}). Rapprochements : au meilleur moment visible de la nuit, au-dessus de l'horizon du lieu.
				Ciel prévu sur 16 jours (Open-Meteo).
			</p>
		</div>
	{/if}
</div>

<style>
	.event-row {
		grid-template-columns: 1.5rem 9.5rem minmax(0, 1fr) auto;
	}
	.event-row:hover {
		background: #1a1a1d;
	}
</style>

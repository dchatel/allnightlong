<script lang="ts">
	import { appState, type Location } from '$lib/state.svelte';
	import { cachedEvents, EVENT_TYPES, eventTarget, nightAfterMonths, type EventType, type SkyEvent } from '$lib/events';
	import { currentNightDate, isClear, nightFrame, planTime, shiftNight } from '$lib/planning';

	// Vue « À venir » de l'onglet Cette nuit : les événements des prochains mois en calendrier (une case
	// par nuit, le soir de la date) ou en liste groupée par semaine, avec la prévision de nébulosité
	// des 16 premiers jours. Un clic ouvre la nuit ; le survol d'un événement montre son détail.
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

	// Heures dégagées d'une nuit (coucher → lever du Soleil), si la prévision la couvre
	function nightClear(night: string) {
		if (byHour.size === 0) return null;
		const hours = nightFrame(night, location, 60 * 60_000).times.map(t => isClear(byHour.get(hourKey(t)))).filter(v => v !== null);
		return hours.length ? { clear: hours.filter(Boolean).length, total: hours.length } : null;
	}
	function nightSky(night: string) {
		const c = nightClear(night);
		if (!c) return null;
		const icon = c.clear >= c.total * 0.75 ? '☀' : c.clear === 0 ? '☁' : '⛅';
		const word = c.clear >= c.total * 0.75 ? 'dégagé' : c.clear === 0 ? 'couvert' : 'en partie';
		return { icon, word, text: `Ciel prévu : ${c.clear} h dégagée${c.clear > 1 ? 's' : ''} sur ${c.total}` };
	}

	// Ciel prévu autour d'un événement (± 1 h), ou nuits dégagées d'une période sans Lune
	function weather(e: SkyEvent): string {
		if (e.type === 'moonPhase' || byHour.size === 0) return '';
		if (e.type === 'moonFree' && e.end) {
			let clear = 0, known = 0;
			for (let night = e.nightDate; night <= (e.endNight ?? e.nightDate); night = shiftNight(night, 1)) {
				const c = nightClear(night);
				if (!c) continue;
				known++;
				if (c.clear >= c.total / 2) clear++;
			}
			return known ? `☀ ${clear} nuit${clear > 1 ? 's' : ''} dégagée${clear > 1 ? 's' : ''} sur ${known} prévue${known > 1 ? 's' : ''}` : '';
		}
		const around = [-60, 0, 60].map(m => isClear(byHour.get(hourKey(e.time + m * 60_000)))).filter(v => v !== null);
		if (!around.length) return '';
		const clear = around.filter(Boolean).length;
		return clear === around.length ? '☀ dégagé prévu' : clear === 0 ? '☁ couvert prévu' : '⛅ en partie couvert';
	}

	let hidden = $derived(new Set(appState.planHiddenEventTypes));
	let shown = $derived((events ?? []).filter(e => !hidden.has(e.type)));
	let counts = $derived.by(() => {
		const c: Record<string, number> = {};
		for (const e of events ?? []) c[e.type] = (c[e.type] ?? 0) + 1;
		return c;
	});
	function toggleType(key: EventType) {
		const next = hidden.has(key) ? appState.planHiddenEventTypes.filter(k => k !== key) : [...appState.planHiddenEventTypes, key];
		appState.setPlanPreference('planHiddenEventTypes', next);
	}

	const weekFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });
	const dayFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
	const dayFormatUtc = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
	const monthFormat = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
	const day = (t: number) => (utc ? dayFormatUtc : dayFormat).format(new Date(t)).replace(/\./g, '');
	const nightDay = (night: string) => dayFormat.format(new Date(`${night}T12:00:00`)).replace(/\./g, '');
	function mondayOf(nightDate: string) {
		const d = new Date(`${nightDate}T12:00:00`);
		d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
		return d;
	}
	const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

	// --- Liste groupée par semaine ---
	let weeks = $derived.by(() => {
		const groups: { key: string; label: string; items: SkyEvent[] }[] = [];
		for (const e of shown) {
			const monday = mondayOf(e.nightDate);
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

	// --- Calendrier : semaines du lundi au dimanche, de la semaine de ce soir à la dernière nuit ---
	const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
	let calendar = $derived.by(() => {
		const byNight = new Map<string, SkyEvent[]>();
		const phases = new Map<string, SkyEvent>();
		const periods = shown.filter(e => e.type === 'moonFree');
		for (const e of shown) {
			if (e.type === 'moonFree') continue;
			if (e.type === 'moonPhase') phases.set(e.nightDate, e);
			else byNight.set(e.nightDate, [...(byNight.get(e.nightDate) ?? []), e]);
		}
		const rows: {
			key: string;
			days: { night: string; num: string; month: string; inRange: boolean; phase?: SkyEvent; items: SkyEvent[] }[];
			bands: { e: SkyEvent; col: number; span: number; starts: boolean; ends: boolean }[];
		}[] = [];
		for (let monday = isoDay(mondayOf(first)); monday <= last; monday = shiftNight(monday, 7)) {
			const nights = Array.from({ length: 7 }, (_, i) => shiftNight(monday, i));
			const sunday = nights[6];
			const days = nights.map((night, i) => {
				const d = new Date(`${night}T12:00:00`);
				return {
					night,
					num: String(d.getDate()),
					// Mois écrit le 1er du mois et dans la toute première case
					month: d.getDate() === 1 || (rows.length === 0 && i === 0) ? monthFormat.format(d).replace('.', '') : '',
					inRange: night >= first && night <= last,
					phase: phases.get(night),
					items: byNight.get(night) ?? []
				};
			});
			const bands = periods
				.filter(e => e.nightDate <= sunday && (e.endNight ?? e.nightDate) >= monday)
				.map(e => {
					const from = e.nightDate < monday ? monday : e.nightDate;
					const to = (e.endNight ?? e.nightDate) > sunday ? sunday : (e.endNight ?? e.nightDate);
					return { e, col: nights.indexOf(from) + 1, span: nights.indexOf(to) - nights.indexOf(from) + 1, starts: from === e.nightDate, ends: to === e.endNight };
				});
			rows.push({ key: monday, days, bands });
		}
		return rows;
	});

	// Ouvre la nuit ; depuis un événement qui concerne une cible, la met en avant et déplie sa ligne
	function open(night: string, e?: SkyEvent) {
		const target = e ? eventTarget(e, appState.targets) : null;
		appState.planFocusTargetId = target?.id ?? null;
		appState.planFocusFrom = "depuis l'événement";
		appState.planNight = night;
		appState.planView = 'night';
	}

	// --- Infobulle de survol : placée sous l'élément, gardée dans la fenêtre ---
	let tip = $state<{ e: SkyEvent; sky: string; x: number; y: number; above: boolean } | null>(null);
	function showTip(event: MouseEvent | FocusEvent, e: SkyEvent) {
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const width = 340;
		const x = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
		const above = rect.bottom + 170 > window.innerHeight;
		tip = { e, sky: weather(e), x, y: above ? rect.top - 6 : rect.bottom + 6, above };
	}
	const hideTip = () => (tip = null);

	function setLayout(layout: 'calendar' | 'list') {
		appState.setPlanPreference('planEventsLayout', layout);
	}
</script>

<div class="flex flex-col min-h-0 flex-1">
	<div class="flex items-start gap-4 mb-3">
		<!-- Types d'événements affichés -->
		<div class="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-surface-300 flex-1" role="group" aria-label="Types d'événements affichés">
			{#each EVENT_TYPES as type (type.key)}
				<label class="flex items-center gap-1.5 cursor-pointer select-none">
					<input type="checkbox" checked={!hidden.has(type.key)} onchange={() => toggleType(type.key)} />
					<span>{type.icon} {type.label}</span>
					<span class="text-surface-500">({counts[type.key] ?? 0})</span>
				</label>
			{/each}
		</div>
		<!-- Calendrier ou liste -->
		<div class="flex rounded border border-[#444] overflow-hidden text-xs shrink-0" role="tablist" aria-label="Présentation">
			{#each [{ key: 'calendar', label: '▦ Calendrier' }, { key: 'list', label: '☰ Liste' }] as layout (layout.key)}
				{@const active = appState.planEventsLayout === layout.key}
				<button role="tab" aria-selected={active} class="layout-btn" class:layout-active={active}
					onclick={() => setLayout(layout.key as 'calendar' | 'list')}>{active ? '✓ ' : ''}{layout.label}</button>
			{/each}
		</div>
	</div>

	{#if events === null}
		<p class="text-sm text-surface-400">Calcul des événements…</p>
	{:else}
		<div class="flex-1 min-h-0 overflow-y-auto pr-1" onscroll={hideTip}>
			{#if appState.planEventsLayout === 'calendar'}
				<div class="grid grid-cols-7 gap-px sticky top-0 z-10 bg-[#121214] pb-1">
					{#each WEEKDAYS as name (name)}
						<div class="text-[11px] uppercase font-bold tracking-widest text-surface-400 px-2">{name}</div>
					{/each}
				</div>
				<div class="space-y-px">
					{#each calendar as week (week.key)}
						<div class="week grid grid-cols-7 gap-px">
							{#each week.days as d, i (d.night)}
								<!-- Case de la nuit (fond, bordure, clic) -->
								<button type="button" class="cell" class:cell-out={!d.inRange} class:cell-today={d.night === first}
									style="grid-column: {i + 1}; grid-row: 1 / 4" disabled={!d.inRange}
									title={d.inRange ? `Ouvrir la nuit du ${nightDay(d.night)}` : ''} aria-label={`Nuit du ${nightDay(d.night)}`}
									onclick={() => open(d.night)}></button>
								<!-- Date, phase, ciel prévu -->
								<div class="cell-head" style="grid-column: {i + 1}; grid-row: 1">
									<span class="text-sm {d.inRange ? 'text-white' : 'text-surface-600'}" class:font-bold={d.night === first || d.month}>
										{d.num}{#if d.month}<span class="text-xs">{` ${d.month}`}</span>{/if}
									</span>
									{#if d.night === first}<span class="text-[10px] font-bold text-white">ce soir</span>{/if}
									<span class="ml-auto flex items-center gap-1.5">
										{#if d.inRange}
											{@const sky = nightSky(d.night)}
											{#if sky}<span class="text-[11px] text-surface-300 whitespace-nowrap" title={sky.text}>{sky.icon}<span class="sky-word"> {sky.word}</span></span>{/if}
										{/if}
										{#if d.phase}
											<span class="ev-hover text-sm leading-none" role="note" aria-label={d.phase.title}
												onmouseenter={ev => showTip(ev, d.phase!)} onmouseleave={hideTip}>{d.phase.icon}</span>
										{/if}
									</span>
								</div>
								<!-- Événements de la nuit -->
								<div class="cell-events" style="grid-column: {i + 1}; grid-row: 3">
									{#each d.items as e (e.id)}
										<button type="button" class="ev ev-hover" onclick={() => open(d.night, e)}
											onmouseenter={ev => showTip(ev, e)} onmouseleave={hideTip} onfocus={ev => showTip(ev, e)} onblur={hideTip}>
											<span class="shrink-0 w-4 text-center">{e.icon}</span>
											<span class="truncate">{e.short}</span>
											{#if e.verdict === 'très favorable'}<span class="shrink-0 font-bold" aria-label="très favorable">★</span>{/if}
										</button>
									{/each}
								</div>
							{/each}
							<!-- Périodes sans Lune : bandes hachurées à travers les jours -->
							{#each week.bands as band (band.e.id)}
								<button type="button" class="band ev-hover" class:band-start={band.starts} class:band-end={band.ends}
									style="grid-column: {band.col} / span {band.span}; grid-row: 2"
									onclick={() => open(band.e.nightDate)}
									onmouseenter={ev => showTip(ev, band.e)} onmouseleave={hideTip} onfocus={ev => showTip(ev, band.e)} onblur={hideTip}>
									<span class="band-label">{band.starts ? '🌑 ' : '… '}{band.e.short}{band.ends ? '' : ' …'}</span>
								</button>
							{/each}
						</div>
					{/each}
				</div>
			{:else}
				<div class="space-y-4">
					{#each weeks as week (week.key)}
						<section>
							<h3 class="text-[11px] uppercase font-bold tracking-widest text-surface-400 border-b border-[#2a2a2d] pb-1 mb-1">{week.label}</h3>
							<div class="divide-y divide-[#2a2a2d]/60">
								{#each week.items as e (e.id)}
									{@const sky = weather(e)}
									<button type="button" onclick={() => open(e.nightDate, e)} class="event-row w-full text-left grid gap-3 py-1.5 px-2 rounded"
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
				</div>
			{/if}
			<p class="text-[11px] text-surface-500 pt-3">
				Calculé pour {location.label}, du {nightDay(first)} au {nightDay(last)} ({utc ? 'heures TU' : 'heures locales'}).
				Une case = la nuit qui commence le soir de cette date. ★ : étoiles filantes très favorables.
				Rapprochements : au meilleur moment visible de la nuit, au-dessus de l'horizon du lieu. Ciel prévu sur 16 jours (Open-Meteo).
			</p>
		</div>
	{/if}
</div>

{#if tip}
	{@const target = eventTarget(tip.e, appState.targets)}
	<!-- Détail de l'événement survolé -->
	<div class="tip" style="left: {tip.x}px; top: {tip.y}px" class:tip-above={tip.above} role="tooltip">
		<div class="text-sm text-white"><b>{tip.e.icon} {tip.e.title}</b></div>
		<div class="text-xs text-surface-300">
			{#if tip.e.type === 'moonFree' && tip.e.end}
				du soir du {nightDay(tip.e.nightDate)} au matin du {day(tip.e.end)}
			{:else}
				{day(tip.e.time)} · {hm(tip.e.time)} {utc ? 'TU' : ''}
			{/if}
		</div>
		{#if tip.e.verdict}<div class="text-xs text-white mt-1">{tip.e.verdict}</div>{/if}
		{#if tip.e.detail}<div class="text-xs text-surface-300 mt-1">{tip.e.detail}</div>{/if}
		{#if tip.sky}<div class="text-xs text-surface-200 mt-1">{tip.sky}</div>{/if}
		<div class="text-[10px] text-surface-500 mt-1.5">Clic : ouvrir la nuit{target ? `, ta cible ${target.name} mise en avant` : ''}</div>
	</div>
{/if}

<style>
	.week {
		grid-template-rows: auto 1.4rem 1fr;
	}
	.cell {
		background: #18181b;
		border: 1px solid #27272a;
		min-height: 6.5rem;
		cursor: pointer;
	}
	.cell:hover {
		border-color: #71717a;
	}
	.cell-out {
		background: #121214;
		border-style: dashed;
		cursor: default;
	}
	.cell-out:hover {
		border-color: #27272a;
	}
	/* Ce soir : bordure épaisse claire (en plus du mot « ce soir ») */
	.cell-today {
		border: 2px solid #e4e4e7;
	}
	.cell-head {
		container-type: inline-size;
		white-space: nowrap;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.3rem 0.5rem 0.15rem;
		pointer-events: none;
		min-width: 0;
	}
	.cell-head .ev-hover,
	.cell-head [title] {
		pointer-events: auto;
		cursor: default;
	}
	/* Case étroite : l'icône du ciel seule (le mot reste au survol) */
	@container (max-width: 10.5rem) {
		.sky-word {
			display: none;
		}
	}
	.cell-events {
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 0.1rem 0.3rem 0.35rem;
		pointer-events: none;
		min-width: 0;
	}
	.ev {
		pointer-events: auto;
		display: flex;
		align-items: center;
		gap: 0.3rem;
		min-width: 0;
		font-size: 11.5px;
		line-height: 1.35;
		color: #e4e4e7;
		padding: 0.05rem 0.2rem;
		border-radius: 3px;
		text-align: left;
	}
	.ev:hover,
	.ev:focus-visible {
		background: #3f3f46;
		color: white;
	}
	/* Période sans Lune : hachures grises et texte, sans couleur */
	.band {
		margin: 0.1rem 0;
		height: 1.15rem;
		display: flex;
		align-items: center;
		min-width: 0;
		background: repeating-linear-gradient(135deg, #3f3f46 0 3px, #26262a 3px 8px);
		border-top: 1px solid #71717a;
		border-bottom: 1px solid #71717a;
		z-index: 1;
	}
	.band-start {
		margin-left: 0.35rem;
		border-left: 1px solid #71717a;
		border-radius: 4px 0 0 4px;
	}
	.band-end {
		margin-right: 0.35rem;
		border-right: 1px solid #71717a;
		border-radius: 0 4px 4px 0;
	}
	.band:hover .band-label {
		background: #3f3f46;
	}
	.band-label {
		font-size: 10.5px;
		color: white;
		background: #121214;
		padding: 0 0.35rem;
		margin-left: 0.3rem;
		border-radius: 3px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.layout-btn {
		padding: 0.3rem 0.7rem;
		color: #a1a1aa;
		background: #1c1c20;
	}
	.layout-btn:hover {
		color: white;
	}
	.layout-active {
		color: white;
		font-weight: 700;
		background: #3f3f46;
	}
	.event-row {
		grid-template-columns: 1.5rem 9.5rem minmax(0, 1fr) auto;
	}
	.event-row:hover {
		background: #1a1a1d;
	}
	.tip {
		position: fixed;
		z-index: 60;
		width: 340px;
		padding: 0.5rem 0.7rem;
		background: #0c0c0e;
		border: 1px solid #52525b;
		border-radius: 6px;
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.5);
		pointer-events: none;
	}
	.tip-above {
		transform: translateY(-100%);
	}
</style>

<script lang="ts">
	import { appState } from '$lib/state.svelte';
	import { targetCoords } from '$lib/astro';
	import {
		currentNightDate, isClear, planHour, planTime, minutesText, nightFrame, planNight, shiftNight, SLOT_REASONS,
		type Segment, type TargetPlan
	} from '$lib/planning';
	import AltitudeChart, { CHART_LEFT, CHART_RIGHT } from './AltitudeChart.svelte';
	import { tick } from 'svelte';
	import UpcomingEvents from './UpcomingEvents.svelte';
	import { cachedEvents, eventsOfNight } from '$lib/events';

	// Onglet « Cette nuit » : pour chaque cible, quand elle est utilisable cette nuit et, sinon, pourquoi.
	// Heures locales : on prépare sa soirée à l'heure de la montre.

	const LABEL_W = 190;
	const RIGHT_W = 190;
	const ROW_H = 22;

	let width = $state(900);
	// 24 px d'écarts entre colonnes, 20 px pour la barre de défilement verticale
	let timelineW = $derived(Math.max(200, width - LABEL_W - RIGHT_W - 44));
	let expanded = $state<number | null>(null);

	let location = $derived(appState.planLocation);
	let flagged = $derived(appState.targets.filter(t => t.toObserve));
	// Liste « À observer » par défaut ; toutes les cibles tant qu'aucune n'est cochée
	let useAll = $derived(appState.planList === 'all' || flagged.length === 0);
	let focused = $derived(appState.targets.find(t => t.id === appState.planFocusTargetId) ?? null);
	// La cible d'où l'on vient est affichée même hors de la liste ☆
	let candidates = $derived(useAll || !focused || focused.toObserve ? (useAll ? appState.targets : flagged) : [...flagged, focused]);
	let withoutCoords = $derived(candidates.filter(t => !targetCoords(t)).length);

	let frame = $derived(location ? nightFrame(appState.planNight, location) : null);
	let forecastKey = $derived(location ? `${location.id}|${appState.planNight}` : '');
	let forecast = $derived(appState.forecasts[forecastKey] ?? []);
	let forecastStatus = $derived(appState.forecastStatus[forecastKey] ?? '');

	$effect(() => {
		if (location && frame) appState.loadForecast(location, appState.planNight, frame.t0, frame.t1);
	});

	// Arrivée depuis la grille d'une cible : sa ligne est dépliée et amenée à l'écran
	let rowElements: Record<number, HTMLElement> = {};
	$effect(() => {
		const id = appState.planFocusTargetId;
		if (id == null) return;
		expanded = id;
		tick().then(() => rowElements[id]?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
	});

	// Événements de la nuit (calculés sur un mois autour d'elle : la période sans Lune qui la contient)
	let nightSkyEvents = $derived.by(() => {
		if (!location || appState.planView !== 'night') return [];
		const darkLimit = appState.settings.planTwilight === 'nautical' ? -12 : -18;
		const all = cachedEvents(location, shiftNight(appState.planNight, -15), shiftNight(appState.planNight, 15), darkLimit);
		const hidden = new Set(appState.planHiddenEventTypes);
		return eventsOfNight(all, appState.planNight).filter(e => !hidden.has(e.type));
	});

	let plan = $derived(location ? planNight(appState.planNight, location, candidates, appState.settings, forecast) : null);

	let rows = $derived.by(() => {
		if (!plan) return [] as TargetPlan[];
		let list = plan.plans.slice();
		if (appState.planHideEmpty) list = list.filter(p => p.usefulMinutes > 0 || p.target.id === appState.planFocusTargetId);
		if (appState.planSort === 'useful') list.sort((a, b) => b.usefulMinutes - a.usefulMinutes || a.target.name.localeCompare(b.target.name));
		else if (appState.planSort === 'best') list.sort((a, b) => (a.bestTime ?? Infinity) - (b.bestTime ?? Infinity));
		else list.sort((a, b) => a.target.name.localeCompare(b.target.name, 'fr', { numeric: true }));
		return list;
	});

	const x = (t: number) => (plan && plan.t1 > plan.t0 ? ((t - plan.t0) / (plan.t1 - plan.t0)) * timelineW : 0);

	// Heures locales ou TU, selon le réglage de la planification
	let utc = $derived(appState.settings.planTimeZone === 'utc');
	const hm = (t: number | Date | null | undefined) => planTime(t, utc);

	// Graduations à chaque heure ronde, libellées une heure sur deux
	let ticks = $derived.by(() => {
		if (!plan) return [];
		const list: { t: number; label: string }[] = [];
		const first = new Date(plan.t0);
		if (utc) first.setUTCMinutes(0, 0, 0);
		else first.setMinutes(0, 0, 0);
		for (let t = first.getTime() + 3_600_000; t < plan.t1; t += 3_600_000) {
			const hour = planHour(t, utc);
			list.push({ t, label: hour % 2 === 0 ? `${String(hour).padStart(2, '0')} h` : '' });
		}
		return list;
	});

	// Bande du ciel : jour, crépuscules, nuit noire (des gris, libellés dessous)
	const SKY = [
		{ above: -6, fill: '#71717a' },
		{ above: -12, fill: '#52525b' },
		{ above: -18, fill: '#3f3f46' },
		{ above: -91, fill: '#1f1f26' }
	];
	let skyBands = $derived.by(() => {
		if (!plan) return [];
		const bands: { from: number; to: number; fill: string }[] = [];
		for (const s of plan.sun) {
			const fill = (SKY.find(b => s.alt > b.above) ?? SKY[SKY.length - 1]).fill;
			const last = bands[bands.length - 1];
			if (last && last.fill === fill) last.to = s.t + 5 * 60_000;
			else bands.push({ from: s.t, to: s.t + 5 * 60_000, fill });
		}
		return bands;
	});

	// Nébulosité prévue, heure par heure (nuages bas et moyens : ce qui bouche le ciel)
	let cloudHours = $derived.by(() => {
		if (!plan) return [];
		return forecast
			.map(r => ({ t: Date.parse(`${r.time.replace(' ', 'T')}:00Z`), r }))
			.filter(h => h.t >= plan.t0 - 1_800_000 && h.t <= plan.t1)
			.map(h => ({
				t: h.t,
				cover: h.r.cloudLow == null || h.r.cloudMid == null ? null : Math.max(h.r.cloudLow, h.r.cloudMid),
				high: h.r.cloudHigh,
				clear: isClear(h.r)
			}));
	});

	let nightLabel = $derived.by(() => {
		const first = new Date(`${appState.planNight}T12:00:00`);
		const next = new Date(first);
		next.setDate(next.getDate() + 1);
		const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric' });
		const month = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });
		const sameMonth = first.getMonth() === next.getMonth();
		return `Nuit du ${sameMonth ? day.format(first) : month.format(first)} au ${month.format(next)}`;
	});
	let isTonight = $derived(appState.planNight === currentNightDate());

	function segmentTitle(segment: Segment) {
		return `${hm(segment.from)} → ${hm(segment.to)} · ${SLOT_REASONS[segment.state]}`;
	}

	// Raison écrite sur un créneau hachuré, quand il est assez large pour la porter
	function segmentLabel(segment: Segment) {
		const w = x(segment.to) - x(segment.from);
		const text = SLOT_REASONS[segment.state];
		return w > text.length * 6 + 6 ? text : '';
	}
</script>

<section class="flex flex-col min-h-0 h-full" bind:clientWidth={width}>
	<!-- La nuit ou les événements à venir ; nuit, lieu, liste, tri -->
	<div class="flex flex-wrap items-center gap-3 mb-4">
		<div class="flex rounded border border-[#444] overflow-hidden text-xs" role="tablist" aria-label="Vue">
			{#each [{ key: 'night', label: 'La nuit' }, { key: 'upcoming', label: 'À venir' }] as view (view.key)}
				<button role="tab" aria-selected={appState.planView === view.key} class="view-btn" class:view-active={appState.planView === view.key}
					onclick={() => (appState.planView = view.key as 'night' | 'upcoming')}>{appState.planView === view.key ? '✓ ' : ''}{view.label}</button>
			{/each}
		</div>
		{#if appState.planView === 'night'}
		<button class="nav-btn" title="Nuit précédente" onclick={() => (appState.planNight = shiftNight(appState.planNight, -1))}>‹</button>
		<h2 class="text-lg font-bold text-white min-w-[15rem] text-center">{nightLabel}</h2>
		<button class="nav-btn" title="Nuit suivante" onclick={() => (appState.planNight = shiftNight(appState.planNight, 1))}>›</button>
		{#if !isTonight}
			<button class="text-xs text-indigo-300 hover:text-white underline" onclick={() => (appState.planNight = currentNightDate())}>Cette nuit</button>
		{/if}
		<input type="date" class="form-input text-xs" style="width: 9.5rem" title="Choisir la nuit (date du soir)"
			value={appState.planNight} onchange={e => e.currentTarget.value && (appState.planNight = e.currentTarget.value)} />
		{:else}
			<h2 class="text-lg font-bold text-white">Événements à venir</h2>
		{/if}

		<select class="form-input text-xs" style="width: 12rem" title="Lieu"
			value={location?.id ?? ''} onchange={e => appState.setPlanPreference('planLocationId', Number(e.currentTarget.value))}>
			{#each appState.locations as loc (loc.id)}
				<option value={loc.id}>{loc.label}</option>
			{/each}
		</select>

		{#if appState.planView === 'night'}
		<div class="flex items-center gap-3 ml-auto text-xs text-surface-300">
			<select class="form-input text-xs" style="width: 12rem" title="Cibles affichées"
				value={appState.planList} onchange={e => appState.setPlanPreference('planList', e.currentTarget.value)}>
				<option value="toObserve">Cibles ☆ à observer ({flagged.length})</option>
				<option value="all">Toutes les cibles ({appState.targets.length})</option>
			</select>
			<select class="form-input text-xs" style="width: 11rem" title="Ordre"
				value={appState.planSort} onchange={e => appState.setPlanPreference('planSort', e.currentTarget.value)}>
				<option value="useful">Tri : durée utile</option>
				<option value="best">Tri : passage au plus haut</option>
				<option value="name">Tri : nom</option>
			</select>
			<label class="flex items-center gap-1.5 cursor-pointer select-none">
				<input type="checkbox" checked={appState.planHideEmpty}
					onchange={e => appState.setPlanPreference('planHideEmpty', e.currentTarget.checked)} />
				Masquer les cibles sans créneau
			</label>
		</div>
		{/if}
	</div>

	{#if !location}
		<p class="text-sm text-surface-400">Ajoutez un lieu (onglet Observations, fiche d'une observation) pour planifier une nuit.</p>
	{:else if appState.planView === 'upcoming'}
		<UpcomingEvents {location} />
	{:else if plan}
		<!-- Repères de la nuit -->
		<div class="text-xs text-surface-300 mb-2 flex flex-wrap gap-x-5 gap-y-1">
			<span>Coucher du Soleil <b class="text-white">{hm(plan.events.sunset)}</b></span>
			<span>
				{appState.settings.planTwilight === 'nautical' ? 'Nuit nautique' : 'Nuit astronomique'}
				<b class="text-white">
					{hm(appState.settings.planTwilight === 'nautical' ? plan.events.nauticalDusk : plan.events.astroDusk) || '—'}
					→ {hm(appState.settings.planTwilight === 'nautical' ? plan.events.nauticalDawn : plan.events.astroDawn) || '—'}
				</b>
			</span>
			<span>Lever du Soleil <b class="text-white">{hm(plan.events.sunrise)}</b></span>
			<span>
				Lune <b class="text-white">{Math.round(plan.illumination)} %</b>
				{#if plan.moonUp.length}
					· levée {plan.moonUp.map(s => `${hm(s.from)} → ${hm(s.to)}`).join(', ')}
					· distance exigée <b class="text-white">{Math.round(plan.moonLimit)}°</b>
				{:else}
					· couchée toute la nuit
				{/if}
			</span>
			<span class="text-surface-500">{utc ? 'heures TU' : 'heures locales'}</span>
		</div>
		{#if nightSkyEvents.length}
			<!-- Événements de la nuit (marqués aussi sur l'axe du temps) -->
			<div class="text-xs text-surface-300 mb-2 flex flex-wrap gap-x-5 gap-y-1">
				<span class="text-surface-400">Événements</span>
				{#each nightSkyEvents as e (e.id)}
					<span title={e.detail}>
						{e.icon} <b class="text-white">{e.title}</b>
						{#if e.type === 'moonFree'}(jusqu'au matin du {shiftNight(e.endNight ?? e.nightDate, 1).split('-').reverse().slice(0, 2).join('/')}){:else}{hm(e.time)}{/if}
						{#if e.verdict}<span class="text-surface-200">— {e.verdict}</span>{/if}
					</span>
				{/each}
			</div>
		{/if}

		{#if !plan.hasDark}
			<p class="text-xs text-amber-200 border border-amber-700/60 rounded px-3 py-2 mb-2">
				⚠ Pas de {appState.settings.planTwilight === 'nautical' ? 'nuit nautique' : 'nuit astronomique'} cette nuit :
				le Soleil ne descend pas sous {String(plan.darkLimit).replace("-", "−")}°.
				{#if appState.settings.planTwilight === 'astro'}Pour planifier quand même, choisissez « Dès la nuit nautique » dans les réglages (Planification).{/if}
			</p>
		{/if}

		<div class="flex-1 min-h-0 overflow-y-auto pr-1">
			<!-- Ciel, Lune, nuages, axe -->
			<div class="flex items-end gap-3 sticky top-0 bg-[#121214] z-10 pb-1">
				<div style="width: {LABEL_W}px" class="shrink-0 text-[11px] text-surface-400 space-y-[5px] text-right pb-[20px]">
					<div class="h-[14px]">Ciel</div>
					<div class="h-[12px]">Lune</div>
					<div class="h-[16px]">Nuages bas et moyens</div>
				</div>
				<svg width={timelineW} height="76" class="shrink-0 overflow-visible" role="img" aria-label="Ciel, Lune et nuages pendant la nuit">
					{#each skyBands as band, i (i)}
						<rect x={x(band.from)} y="0" width={Math.max(0, x(band.to) - x(band.from))} height="14" fill={band.fill} />
					{/each}
					<rect x="0" y="0" width={timelineW} height="14" fill="none" stroke="#3f3f46" />
					{#if plan.hasDark}
						{@const dusk = appState.settings.planTwilight === 'nautical' ? plan.events.nauticalDusk : plan.events.astroDusk}
						{@const dawn = appState.settings.planTwilight === 'nautical' ? plan.events.nauticalDawn : plan.events.astroDawn}
						{#if dusk && dawn}
							<text x={(x(dusk.getTime()) + x(dawn.getTime())) / 2} y="10.5" text-anchor="middle" font-size="9.5" fill="#a1a1aa">nuit noire</text>
						{/if}
					{/if}
					{#each plan.moonUp as moon, i (i)}
						<rect x={x(moon.from)} y="19.5" width={Math.max(0, x(moon.to) - x(moon.from))} height="11" fill="none" stroke="#a1a1aa" stroke-dasharray="3 2">
							<title>Lune levée {hm(moon.from)} → {hm(moon.to)}</title>
						</rect>
					{/each}
					{#each cloudHours as hour (hour.t)}
						{@const hx = x(hour.t)}
						{#if hour.cover != null && hx > -10 && hx < timelineW + 10}
							<rect x={hx - 9} y="36" width="18" height="16" rx="2" fill="#d4d4d8" fill-opacity={0.08 + (hour.cover / 100) * 0.55}
								stroke={hour.clear ? '#e4e4e7' : 'none'} stroke-width="1">
								<title>{hm(hour.t)} · nuages bas/moyens {hour.cover} %, hauts {hour.high ?? '?'} %{hour.clear ? ' · dégagé' : ''}</title>
							</rect>
							<text x={hx} y="48" text-anchor="middle" font-size="10" fill={hour.cover > 45 ? '#121214' : '#e4e4e7'} font-weight={hour.clear ? 700 : 400}>{hour.cover}</text>
						{/if}
					{/each}
					{#if cloudHours.length === 0}
						<text x="0" y="48" font-size="11" fill="#8b8b94">
							{forecastStatus === 'loading' ? 'Prévision en cours…' : forecastStatus ? `Prévision indisponible : ${forecastStatus}` : 'Pas de prévision pour cette nuit (au-delà de 16 jours ou passée).'}
						</text>
					{/if}
					{#each ticks as tick (tick.t)}
						<line x1={x(tick.t)} x2={x(tick.t)} y1="58" y2={tick.label ? 64 : 61} stroke="#52525b" />
						{#if tick.label}<text x={x(tick.t)} y="75" text-anchor="middle" font-size="10" fill="#a1a1aa">{tick.label}</text>{/if}
					{/each}
					<line x1="0" x2={timelineW} y1="58" y2="58" stroke="#3f3f46" />
					{#each nightSkyEvents.filter(e => e.type !== 'moonFree' && e.time >= plan.t0 && e.time <= plan.t1) as e (e.id)}
						<g>
							<title>{e.title} · {hm(e.time)}</title>
							<line x1={x(e.time)} x2={x(e.time)} y1="0" y2="58" stroke="#f4f4f5" stroke-width="1" stroke-dasharray="1 3" />
							<rect x={x(e.time) - 8} y="54" width="16" height="12" fill="transparent" />
							<text x={x(e.time)} y="66" text-anchor="middle" font-size="10" fill="#f4f4f5">▲</text>
						</g>
					{/each}
				</svg>
				<div style="width: {RIGHT_W}px" class="shrink-0 text-[11px] text-surface-400 pb-[20px]">
					{#if cloudHours.length}chiffre en gras, encadré : heure dégagée{/if}
				</div>
			</div>

			<!-- Une ligne par cible -->
			<div class="divide-y divide-[#2a2a2d]/60 mt-1">
				{#each rows as row (row.target.id)}
					{@const totals = appState.targetTotals(row.target.id)}
					<div bind:this={rowElements[row.target.id]} class:row-focus={row.target.id === appState.planFocusTargetId}>
						<div class="flex items-center gap-3 py-2 hover:bg-[#1a1a1d] cursor-pointer" role="button" tabindex="0"
							onclick={() => (expanded = expanded === row.target.id ? null : row.target.id)}
							onkeydown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), (expanded = expanded === row.target.id ? null : row.target.id))}>
							<div style="width: {LABEL_W}px" class="shrink-0 flex items-start gap-2 min-w-0">
								<button class="star" class:star-on={row.target.toObserve}
									title={row.target.toObserve ? 'Retirer de la liste « À observer »' : 'Ajouter à la liste « À observer »'}
									aria-pressed={!!row.target.toObserve}
									onclick={e => (e.stopPropagation(), appState.toggleToObserve(row.target))}>{row.target.toObserve ? '★' : '☆'}</button>
								<div class="min-w-0">
									<div class="text-sm font-bold text-white truncate">
										{row.target.name}{#if row.target.id === appState.planFocusTargetId}<span class="ml-1.5 text-[10px] font-normal text-surface-300">◀ {appState.planFocusFrom}</span>{/if}
									</div>
									<div class="text-[11px] text-surface-400 truncate">
										{totals.minutes > 0 ? `déjà ${minutesText(totals.minutes)} · ${totals.nights} nuit${totals.nights > 1 ? 's' : ''}` : 'jamais observée'}
									</div>
								</div>
							</div>
							<svg width={timelineW} height={ROW_H} class="shrink-0" role="img" aria-label="Créneaux de {row.target.name}">
								<defs>
									<pattern id="hatch-{row.target.id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
										<line x1="0" y1="0" x2="0" y2="6" stroke="#71717a" stroke-width="2" />
									</pattern>
								</defs>
								{#each ticks as tick (tick.t)}
									<line x1={x(tick.t)} x2={x(tick.t)} y1="0" y2={ROW_H} stroke="#26262b" />
								{/each}
								{#each row.segments as segment, i (i)}
									{#if segment.state !== 'below'}
										{@const sx = x(segment.from)}
										{@const sw = Math.max(1, x(segment.to) - sx)}
										{#if segment.state === 'useful'}
											<rect x={sx} y="3" width={sw} height={ROW_H - 6} fill="#818cf8"><title>{segmentTitle(segment)}</title></rect>
										{:else}
											<rect x={sx} y="5" width={sw} height={ROW_H - 10} fill="url(#hatch-{row.target.id})" stroke="#52525b" stroke-width="0.5">
												<title>{segmentTitle(segment)}</title>
											</rect>
											{@const label = segmentLabel(segment)}
											{#if label}
												<text x={sx + sw / 2} y={ROW_H / 2 + 3.5} text-anchor="middle" font-size="10" fill="#e4e4e7" paint-order="stroke" stroke="#121214" stroke-width="3">{label}</text>
											{/if}
										{/if}
									{/if}
								{/each}
								{#if row.bestTime}
									<line x1={x(row.bestTime)} x2={x(row.bestTime)} y1="0" y2={ROW_H} stroke="#f4f4f5" stroke-width="1" stroke-dasharray="2 2" />
								{/if}
							</svg>
							<div style="width: {RIGHT_W}px" class="shrink-0 text-xs leading-tight">
								{#if row.usefulMinutes > 0}
									<div class="text-white"><b>{minutesText(row.usefulMinutes)}</b> utiles
										{#if row.clearMinutes != null}<span class="text-surface-300"> · {minutesText(row.clearMinutes)} dégagées</span>{/if}
									</div>
								{:else}
									<div class="text-surface-400">aucun créneau utile</div>
								{/if}
								<div class="text-[11px] text-surface-400">
									{#if row.maxAltitude != null}au plus haut {row.maxAltitude}° à {hm(row.bestTime)}{:else}ne se lève pas{/if}
								</div>
							</div>
						</div>
						{#if expanded === row.target.id && frame}
							{@const coords = targetCoords(row.target)}
							{#if coords}
								<!-- Tracé calé sur l'axe des créneaux : ses marges débordent sur les colonnes voisines -->
								<div class="pb-3" style="margin-left: {LABEL_W + 12 - CHART_LEFT}px; width: {timelineW + CHART_LEFT + CHART_RIGHT}px">
									<AltitudeChart targets={[{ name: row.target.name, coords }]} observer={frame.observer} t0={plan.t0} t1={plan.t1}
										horizon={location.horizon} minAltitude={location.minAltitude} {utc} />
								</div>
							{/if}
						{/if}
					</div>
				{:else}
					<p class="text-sm text-surface-400 py-6">
						{appState.planHideEmpty ? 'Aucune cible n’a de créneau utile cette nuit.' : 'Aucune cible avec des coordonnées.'}
					</p>
				{/each}
			</div>

			<!-- Légende et remarques -->
			<div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-surface-400 mt-4 pt-3 border-t border-[#2a2a2d]">
				<span class="flex items-center gap-1.5"><svg width="22" height="12"><rect width="22" height="12" fill="#818cf8" /></svg> utile (plein)</span>
				<span class="flex items-center gap-1.5">
					<svg width="22" height="12"><defs><pattern id="hatch-legend" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#71717a" stroke-width="2" /></pattern></defs><rect width="22" height="12" fill="url(#hatch-legend)" stroke="#52525b" stroke-width="0.5" /></svg>
					levée, mais : crépuscule, Lune, arbre, obstacle ou trop bas (hachuré, raison écrite)
				</span>
				<span class="flex items-center gap-1.5"><svg width="22" height="12"><rect x="0.5" y="0.5" width="21" height="11" fill="none" stroke="#3f3f46" /></svg> sous l'horizon (vide)</span>
				<span class="flex items-center gap-1.5"><svg width="10" height="12"><line x1="5" x2="5" y1="0" y2="12" stroke="#f4f4f5" stroke-dasharray="2 2" /></svg> au plus haut</span>
				{#if useAll && appState.planList === 'toObserve'}
					<span class="text-surface-300">Aucune cible cochée ☆ : toutes les cibles sont affichées.</span>
				{/if}
				{#if withoutCoords}
					<span>{withoutCoords} cible{withoutCoords > 1 ? 's' : ''} sans coordonnées, non affichée{withoutCoords > 1 ? 's' : ''}.</span>
				{/if}
			</div>
		</div>
	{/if}
</section>

<style>
	/* Les textes posés sur les cases laissent passer la souris : l'infobulle de la case s'affiche
	   aussi au-dessus du chiffre, sans curseur de texte */
	svg text {
		pointer-events: none;
		user-select: none;
	}
	/* Cible d'où l'on vient : bord épais et fond plus clair (pas seulement une teinte) */
	.row-focus {
		background: #1c1c22;
		box-shadow: inset 4px 0 0 #e4e4e7;
	}
	.view-btn {
		padding: 0.35rem 0.8rem;
		color: #a1a1aa;
		background: #1c1c20;
	}
	.view-btn:hover {
		color: white;
	}
	/* Vue choisie : coche, gras et fond plus clair */
	.view-active {
		color: white;
		font-weight: 700;
		background: #3f3f46;
	}
	.nav-btn {
		background: #2a2a2d;
		border: 1px solid #444;
		color: white;
		width: 2rem;
		height: 2rem;
		border-radius: 0.375rem;
		font-weight: 700;
	}
	.nav-btn:hover {
		background: #333;
	}
	.star {
		font-size: 1rem;
		line-height: 1.2rem;
		color: #71717a;
	}
	.star:hover,
	.star-on {
		color: #fbbf24;
	}
</style>

<script lang="ts">
	import { appState } from '$lib/state.svelte';
	import { targetCoords } from '$lib/astro';
	import { currentNightDate, minutesText, nightFrame, planNight, shiftNight, SLOT_REASONS, type SlotState } from '$lib/planning';

	// Les 14 prochaines nuits d'une cible : durée utile, Lune et nébulosité prévue (16 jours au plus).
	// Répond à « quand viser cette cible ? » ; un clic ouvre la nuit dans l'onglet Cette nuit.
	const NIGHTS = 14;
	const STEP = 15 * 60_000;

	let { target }: { target: any } = $props();

	let location = $derived(appState.planLocation);
	let coords = $derived(targetCoords(target));
	let first = $derived(currentNightDate());
	let dates = $derived(Array.from({ length: NIGHTS }, (_, i) => shiftNight(first, i)));

	// Une seule prévision pour toute la plage
	let range = $derived.by(() => {
		if (!location) return null;
		const start = nightFrame(dates[0], location, STEP).t0;
		const end = nightFrame(dates[NIGHTS - 1], location, STEP).t1;
		return { start, end, key: `${location.id}|grid|${dates[0]}` };
	});
	$effect(() => {
		if (location && range) appState.loadForecast(location, dates[0], range.start, range.end, range.key);
	});
	let forecast = $derived(range ? (appState.forecasts[range.key] ?? []) : []);

	let nights = $derived.by(() => {
		if (!location || !coords) return [];
		return dates.map(date => {
			const night = planNight(date, location, [target], appState.settings, forecast, STEP);
			const plan = night.plans[0];
			// Sans créneau utile : ce qui empêche le plus longtemps (la cible levée), sinon « sous l'horizon »
			const blocked = new Map<SlotState, number>();
			for (const segment of plan?.segments ?? []) {
				if (segment.state === 'below' || segment.state === 'useful') continue;
				blocked.set(segment.state, (blocked.get(segment.state) ?? 0) + segment.to - segment.from);
			}
			const reason = [...blocked.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'below';
			return {
				reason: SLOT_REASONS[reason],
				date,
				useful: plan?.usefulMinutes ?? 0,
				clear: plan?.clearMinutes ?? null,
				maxAltitude: plan?.maxAltitude ?? null,
				illumination: Math.round(night.illumination),
				moonUp: night.moonUp.length > 0
			};
		});
	});
	let longest = $derived(Math.max(60, ...nights.map(n => n.useful)));
	let hasForecast = $derived(nights.some(n => n.clear !== null));

	// Meilleure nuit : la plus longue dégagée d'après la prévision, sinon la plus longue utile
	let best = $derived.by(() => {
		const score = (n: (typeof nights)[number]) => (hasForecast ? (n.clear ?? -1) : n.useful);
		const top = nights.reduce<(typeof nights)[number] | null>((a, n) => (!a || score(n) > score(a) ? n : a), null);
		return top && score(top) > 0 ? top.date : null;
	});

	const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
	const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
	const label = (date: string) => {
		const d = new Date(`${date}T12:00:00`);
		return { weekday: weekday.format(d).replace('.', ''), day: day.format(d).replace('.', '') };
	};

	function open(date: string) {
		appState.planNight = date;
		appState.planFocusTargetId = target.id;
		appState.planFocusFrom = 'depuis sa fiche';
		appState.planView = 'night';
		appState.leftTab = 'tonight';
	}
</script>

{#if location && coords}
	<section class="bg-[#161619] border border-[#2a2a2d] rounded-xl px-5 py-3 shrink-0">
		<div class="flex items-baseline gap-3 mb-2 text-xs">
			<span class="text-[10px] uppercase font-bold tracking-widest text-surface-400">Les prochaines nuits</span>
			<span class="text-surface-400">à {location.label}</span>
			<span class="ml-auto text-surface-500">
				★ encadrée : la meilleure · ☀ dégagé d’après la prévision Open-Meteo{hasForecast ? '' : ' (indisponible)'} · clic : ouvrir la nuit
			</span>
		</div>
		<div class="grid gap-1.5" style="grid-template-columns: repeat({NIGHTS}, minmax(0, 1fr))">
			{#each nights as night (night.date)}
				{@const name = label(night.date)}
				<button
					type="button"
					onclick={() => open(night.date)}
					class="night text-left rounded px-1.5 py-1 flex flex-col gap-0.5 min-w-0"
					class:night-best={night.date === best}
					title="{name.weekday} {name.day} : {night.useful > 0 ? minutesText(night.useful) + ' utiles' : 'aucun créneau utile (' + night.reason + ')'}{night.clear !== null ? `, ${minutesText(night.clear)} dégagées` : ''}{night.maxAltitude != null ? `, au plus haut ${night.maxAltitude}°` : ''} · Lune {night.illumination} %"
				>
					<span class="text-[10px] text-surface-400 truncate">
						{#if night.date === best}<span class="font-bold text-white">★</span>{/if}
						<span class="capitalize">{name.weekday}</span> {name.day}
					</span>
					<span class="h-1.5 w-full bg-[#26262b] rounded-sm overflow-hidden">
						<span class="block h-full bg-[#818cf8]" style="width: {(night.useful / longest) * 100}%"></span>
					</span>
					<span class="text-[11px] text-white truncate" class:font-bold={night.useful > 0}>
						{night.useful > 0 ? minutesText(night.useful) : `— ${night.reason}`}
					</span>
					<span class="text-[10px] truncate" class:text-surface-300={night.clear} class:text-surface-500={!night.clear}>
						{#if night.clear === null}&nbsp;{:else if night.clear > 0}☀ {minutesText(night.clear)}{:else}☁ couvert{/if}
					</span>
					<span class="text-[10px] text-surface-500 truncate">☾ {night.illumination} %</span>
					
				</button>
			{/each}
		</div>
	</section>
{/if}

<style>
	.night {
		background: #1c1c20;
		border: 1px solid #2a2a2d;
	}
	.night:hover {
		background: #232328;
		border-color: #52525b;
	}
	.night-best {
		border: 2px solid #e4e4e7;
	}
</style>

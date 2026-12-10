<script lang="ts">
	import { appState } from '$lib/state.svelte';
	import { observationsInPeriod } from '$lib/reportData';

	// Période d'un export (carnet PDF, tableau CSV) : dates libres, une année d'un clic, ou tout.
	// Dates « AAAA-MM-JJ », vides : sans limite.
	let { from, to, onchange, idPrefix = 'period' }: {
		from: string;
		to: string;
		onchange: (from: string, to: string) => void;
		idPrefix?: string;
	} = $props();

	let years = $derived([...new Set(appState.observations.map(o => String(o.start ?? '').slice(0, 4)).filter(Boolean))].sort().reverse());
	let count = $derived(observationsInPeriod(from, to).length);
	let all = $derived(!from && !to);
</script>

<section>
	<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Période</h3>
	<div class="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
		<label for="{idPrefix}-from" class="text-xs text-surface-400">Du</label>
		<input id="{idPrefix}-from" type="date" class="form-input text-xs" value={from} onchange={(e) => onchange(e.currentTarget.value, to)} />
		<label for="{idPrefix}-to" class="text-xs text-surface-400">Au</label>
		<input id="{idPrefix}-to" type="date" class="form-input text-xs" value={to} onchange={(e) => onchange(from, e.currentTarget.value)} />
	</div>
	<div class="flex flex-wrap gap-1.5 mt-2">
		{#each years as year (year)}
			{@const selected = from === `${year}-01-01` && to === `${year}-12-31`}
			<button type="button" onclick={() => onchange(`${year}-01-01`, `${year}-12-31`)} aria-pressed={selected}
				class="text-xs rounded px-2 py-0.5 border-2 {selected ? 'border-indigo-400 font-bold text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}">{selected ? '✓ ' : ''}{year}</button>
		{/each}
		<button type="button" onclick={() => onchange('', '')} aria-pressed={all}
			class="text-xs rounded px-2 py-0.5 border-2 {all ? 'border-indigo-400 font-bold text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}">{all ? '✓ ' : ''}Tout</button>
	</div>
	<p class="text-[11px] text-surface-500 mt-1.5">{count} observation{count > 1 ? 's' : ''} sur la période.</p>
</section>

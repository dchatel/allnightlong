<script lang="ts">
	import { apiFetch, type CatalogObject } from '$lib/state.svelte';
	import { objectSummary } from '$lib/catalog';

	// Désignation principale d'une cible, avec les suggestions du catalogue OpenNGC embarqué
	type Suggestion = CatalogObject & { targetId: number | null };

	let {
		id,
		value,
		currentTargetId = null,
		class: className = '',
		onchange,
		onpick
	}: {
		id: string;
		value: string;
		currentTargetId?: number | null;
		class?: string;
		onchange: (value: string) => void;
		onpick: (obj: Suggestion) => void;
	} = $props();

	let results = $state<Suggestion[]>([]);
	let open = $state(false);
	let active = $state(-1);
	let credit = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let request = 0;

	function search(text: string) {
		clearTimeout(timer);
		if (!text.trim()) {
			results = [];
			open = false;
			return;
		}
		timer = setTimeout(async () => {
			const mine = ++request;
			try {
				const res = await apiFetch(`/catalog/search?${new URLSearchParams({ q: text, limit: '12' })}`);
				const data = await res.json();
				if (mine !== request) return;
				results = data.results;
				credit = data.credit;
				active = -1;
				open = true;
			} catch {
				if (mine === request) open = false;
			}
		}, 150);
	}

	function pick(obj: Suggestion) {
		open = false;
		results = [];
		onpick(obj);
	}

	function keydown(e: KeyboardEvent) {
		if (!open || results.length === 0) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			active = (active + 1) % results.length;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			active = active <= 0 ? results.length - 1 : active - 1;
		} else if (e.key === 'Enter' && active >= 0) {
			e.preventDefault();
			pick(results[active]);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			open = false;
		}
	}

	const otherTarget = (obj: Suggestion) => obj.targetId != null && obj.targetId !== currentTargetId;
</script>

<div class="relative">
	<input
		{id}
		type="text"
		class={className}
		{value}
		autocomplete="off"
		role="combobox"
		aria-expanded={open}
		aria-controls="{id}-suggestions"
		aria-autocomplete="list"
		oninput={e => {
			onchange(e.currentTarget.value);
			search(e.currentTarget.value);
		}}
		onkeydown={keydown}
		onblur={() => setTimeout(() => (open = false), 150)}
	/>
	{#if open}
		<div id="{id}-suggestions" role="listbox"
			class="absolute left-0 top-full mt-1 z-30 w-[30rem] max-h-80 overflow-y-auto bg-[#1e1e21] border border-[#444] rounded shadow-xl">
			{#each results as obj, i (obj.id)}
				<button
					type="button"
					role="option"
					aria-selected={i === active}
					class="w-full text-left px-3 py-2 border-b border-[#2a2a2d] last:border-0 hover:bg-[#2a2a2d] flex flex-col gap-0.5"
					class:suggestion-active={i === active}
					onmousedown={e => e.preventDefault()}
					onclick={() => pick(obj)}
				>
					<span class="flex items-baseline gap-2">
						<span class="text-sm font-bold text-white">{obj.name}</span>
						<span class="text-[11px] text-surface-400 truncate">{obj.designations.slice(0, 3).join(', ')}</span>
						<span class="ml-auto text-[11px] text-surface-400 shrink-0">{obj.constellation}</span>
					</span>
					<span class="text-[11px] text-surface-300 truncate">{objectSummary(obj)}</span>
					{#if otherTarget(obj)}
						<span class="text-[11px] text-amber-300">
							{currentTargetId == null ? '↪ déjà dans tes cibles : ouvrir sa fiche' : '⚠ déjà dans tes cibles (doublon)'}
						</span>
					{/if}
				</button>
			{:else}
				<div class="px-3 py-2 text-[11px] text-surface-400">Aucun objet du catalogue ne correspond.</div>
			{/each}
			{#if credit && results.length}
				<div class="px-3 py-1 text-[10px] text-surface-500 border-t border-[#2a2a2d]">Catalogue {credit}</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.suggestion-active {
		background: #2a2a2d;
		box-shadow: inset 3px 0 0 #818cf8;
	}
</style>

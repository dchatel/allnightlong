<script lang="ts">
	import {
		appState, emptyObservationTarget,
		type FieldContents, type ObservationImage, type ObservationTarget
	} from '$lib/state.svelte';
	import { objectSummary, targetFromObject } from '$lib/catalog';
	import type { CatalogObject } from '$lib/state.svelte';

	// « Dans le champ » : objets du catalogue et cibles présents sur une image calée du rapport en cours
	// de modification, à ajouter à l'observation (ou à créer comme cibles).
	let { image, rows }: { image: ObservationImage; rows: ObservationTarget[] } = $props();

	let field = $state<FieldContents | null>(null);
	let loading = $state(false);
	let showAll = $state(false);

	// Recalculé quand le calage change, ou qu'une cible est créée (elle rejoint « Tes cibles »)
	$effect(() => {
		const wcs = image.wcs ? $state.snapshot(image.wcs) : null;
		appState.targets.length;
		if (!wcs) {
			field = null;
			return;
		}
		let cancelled = false;
		loading = true;
		appState.fieldObjects(wcs).then((result) => {
			if (cancelled) return;
			field = result;
			loading = false;
		});
		return () => {
			cancelled = true;
		};
	});

	// Cibles déjà saisies sur l'image : par leurs coordonnées, ou reconnues dans le catalogue
	let targetIds = $derived.by(() => {
		if (!field) return [];
		const ids = [...field.targets.map(t => t.id), ...field.objects.map(o => o.targetId).filter((id): id is number => id != null)];
		return [...new Set(ids)].filter(id => appState.targets.some(t => t.id === id));
	});
	let catalogObjects = $derived(field?.objects.filter(o => o.targetId == null) ?? []);
	let shownObjects = $derived(showAll ? catalogObjects : catalogObjects.filter(o => !o.faint));
	let hiddenCount = $derived(catalogObjects.length - shownObjects.length);

	function inObservation(id: number) {
		return rows.some(r => r.targetId === id);
	}

	// L'image montre déjà des cibles précises : elle montre aussi celle-ci. « Champ entier » reste tel quel.
	function addToObservation(id: number) {
		if (!inObservation(id)) appState.observationForm.targets = [...rows, emptyObservationTarget(id)];
		if (image.targetIds.length && !image.targetIds.includes(id)) image.targetIds = [...image.targetIds, id];
	}

	function createTarget(obj: CatalogObject) {
		appState.openTargetCreator((saved) => addToObservation(saved.id), targetFromObject(obj));
	}
</script>

{#if image.wcs}
	<div class="flex flex-col gap-2 border-t border-[#333] pt-3">
		<span class="text-[10px] text-surface-400">
			Dans le champ
			{#if loading && !field}<span class="text-surface-500"> · recherche…</span>{/if}
		</span>

		{#if field}
			{#if targetIds.length}
				<div class="flex flex-col gap-1">
					<span class="text-[10px] uppercase font-bold text-surface-500">Tes cibles</span>
					{#each targetIds as id (id)}
						<div class="flex items-center justify-between gap-2 text-[11px]">
							<span class="text-white truncate">{appState.targetName(id)}</span>
							{#if inObservation(id)}
								<span class="shrink-0 text-surface-400">✓ dans l'observation</span>
							{:else}
								<button type="button" onclick={() => addToObservation(id)} class="btn-secondary text-[11px] shrink-0">+ Ajouter à l'observation</button>
							{/if}
						</div>
					{/each}
				</div>
			{/if}

			<div class="flex flex-col gap-1">
				<span class="text-[10px] uppercase font-bold text-surface-500">Catalogue</span>
				{#if catalogObjects.length === 0}
					<p class="text-[10px] text-surface-500">Aucun autre objet catalogué sur cette image.</p>
				{/if}
				{#each shownObjects as obj (obj.id)}
					<div class="flex items-center justify-between gap-2 text-[11px]">
						<span class="min-w-0">
							<span class="block text-white font-bold truncate">
								{obj.name}{#if obj.designations.length}<span class="font-normal text-surface-400"> · {obj.designations.slice(0, 2).join(', ')}</span>{/if}
							</span>
							<span class="block text-[10px] text-surface-400 truncate">
								{objectSummary(obj)}{#if !obj.centerInside}<span class="text-surface-500"> · déborde du cadre</span>{/if}
							</span>
						</span>
						<button type="button" onclick={() => createTarget(obj)} class="btn-secondary text-[11px] shrink-0">+ Créer la cible</button>
					</div>
				{/each}
				{#if hiddenCount > 0 || showAll}
					<button type="button" onclick={() => (showAll = !showAll)} class="self-start text-[10px] font-bold text-indigo-400 hover:text-indigo-300">
						{showAll ? 'Masquer les objets discrets' : `+ ${hiddenCount} objet${hiddenCount > 1 ? 's' : ''} discret${hiddenCount > 1 ? 's' : ''} (mag > 14, < 1′) : tout afficher`}
					</button>
				{/if}
			</div>

			<span class="text-[9px] text-surface-500">Catalogue : {field.credit}</span>
		{/if}
	</div>
{/if}

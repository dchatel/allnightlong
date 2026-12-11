<script lang="ts">
	import { appState } from '$lib/state.svelte';
	import TargetFields from '$lib/components/TargetFields.svelte';
	import Input from './Input.svelte';
	import DesignationInput from './DesignationInput.svelte';
	import { minutesText } from '$lib/planning';

    let target = $derived(appState.activeTarget!);
    // Temps de pose retenu cumulé sur toutes les nuits
    let totals = $derived(appState.targetTotals(target.id));

    // Petit helper local : en édition on lit/écrit dans targetForm,
    // sinon on ne fait qu'afficher la valeur de target.
    // Input.svelte n'a pas besoin de connaître cette logique : il reçoit
    // juste value + onchange, comme n'importe quel composant contrôlé.
    function fieldValue(key: string) {
        return appState.isEditingTarget ? appState.targetForm[key] : target[key];
    }
    function setField(key: string) {
        return (v: string) => { appState.targetForm[key] = v; };
    }

    // Noms des champs signalés comme différents du catalogue
    const FIELD_LABELS: Record<string, string> = {
        usualName: 'nom usuel', constellation: 'constellation', otherDesignations: 'désignations', type: 'type',
        magnitude: 'magnitude', colorIndex: 'B − V', surfBrightness: 'brillance surf.', size: 'taille', ra: 'AD', dec: 'DEC'
    };
</script>

<section class="bg-[#1a1a1d] p-6 rounded-lg border border-[#333] shadow-xl shrink-0 flex flex-col gap-5">

	<!-- ================= EN-TÊTE (Pleine largeur) ================= -->
	<div class="flex justify-between items-center border-b border-[#333] pb-4">
		<div class="flex space-x-4" class:items-baseline={!appState.isEditingTarget} class:items-end={appState.isEditingTarget}>
			{#if appState.isEditingTarget}
				<!-- En édition, les deux noms sont étiquetés comme les autres champs de la fiche -->
				<div class="text-xs">
					<label for="target-name" class="text-surface-400 block mb-1">Désignation principale</label>
					<DesignationInput id="target-name" class="form-input text-xl font-bold text-white w-40"
						value={fieldValue('name')} onchange={setField('name')}
						currentTargetId={appState.isNewTarget ? null : appState.targetForm.id}
						onpick={obj => appState.pickCatalogObject(obj)} />
				</div>
				<div class="text-xs">
					<label for="target-usual-name" class="text-surface-400 block mb-1">Nom usuel</label>
					<Input id="target-usual-name" isEditing class="form-input text-sm text-surface-400 w-60"
						value={fieldValue('usualName')} onchange={setField('usualName')} />
				</div>
			{:else}
				<span class="text-2xl font-black text-white">{target.name}</span>
				<span class="text-sm text-surface-400 font-semibold">{target.usualName}</span>
			{/if}
			{#if !appState.isEditingTarget}
				<span class="text-xs text-surface-300" title="Poses retenues × durée de pose, sur toutes les observations de la cible">
					{totals.minutes > 0 ? `${minutesText(totals.minutes)} de pose sur ${totals.nights} nuit${totals.nights > 1 ? 's' : ''}` : 'jamais observée'}
				</span>
			{/if}
		</div>
		
		<div class="flex space-x-2">
			{#if appState.isEditingTarget}
				<button onclick={() => appState.saveTarget()} class="btn-primary">Enregistrer</button>
				<button onclick={() => appState.cancelEditTarget()} class="btn-secondary">Annuler</button>
				<button onclick={() => appState.deleteTarget()} class="btn-danger">Supprimer</button>
			{:else}
				<button onclick={() => appState.toggleToObserve(target)} aria-pressed={!!target.toObserve}
					class="btn-secondary text-xs" class:to-observe={target.toObserve}
					title="La liste « À observer » choisit les cibles de l'onglet Cette nuit">{target.toObserve ? '★ À observer' : '☆ À observer'}</button>
				<button onclick={() => appState.openTargetReport(target)} class="btn-secondary text-xs" title="Dossier PDF : la cible, l'historique et la fiche de chaque observation">Dossier PDF…</button>
				<button onclick={() => appState.startEditTarget()} class="btn-secondary text-xs">Modifier la cible</button>
			{/if}
		</div>
	</div>

	{#if appState.isEditingTarget && appState.catalogDiff}
		<div class="-mt-2 flex flex-wrap items-center gap-3 text-xs text-surface-300 border border-[#444] rounded px-3 py-2">
			<span>
				Champs vides remplis depuis le catalogue. Gardés tels quels, car différents du catalogue :
				<b class="text-white">{appState.catalogDiff.keys.map(k => FIELD_LABELS[k] ?? k).join(', ')}</b>.
			</span>
			<button onclick={() => appState.replaceAllFromCatalog()} class="btn-secondary text-xs">Tout remplacer par le catalogue</button>
			<button onclick={() => (appState.catalogDiff = null)} class="text-surface-400 hover:text-white" title="Garder mes valeurs">✕</button>
		</div>
	{/if}

	<!-- ================= CORPS (2 Colonnes) ================= -->
	<TargetFields
		values={appState.isEditingTarget ? appState.targetForm : target}
		isEditing={appState.isEditingTarget}
		onfield={(key, value) => setField(key)(value)}
		onViewClick={() => appState.showMapModal = true}
	/>
</section>

<style>
	.to-observe {
		color: #fbbf24;
		font-weight: 700;
	}
</style>

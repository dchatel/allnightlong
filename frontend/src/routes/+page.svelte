<script lang="ts">
	// Import du statut partagé
	import { appState } from '$lib/state.svelte';

	// Import des sous-composants
	import Sidebar from '$lib/components/Sidebar.svelte';
	import TargetCard from '$lib/components/TargetCard.svelte';
	import ObservationHistory from '$lib/components/ObservationHistory.svelte';
	import ObservationDetail from '$lib/components/ObservationDetail.svelte';
	import MapModal from '$lib/components/MapModal.svelte';
	import ReportModal from '$lib/components/ReportModal.svelte';
	import CsvModal from '$lib/components/CsvModal.svelte';
	import ShareModal from '$lib/components/ShareModal.svelte';
	import LocationModal from '$lib/components/LocationModal.svelte';
	import NextNights from '$lib/components/NextNights.svelte';
	import TonightView from '$lib/components/TonightView.svelte';
	import ObservationBoard from '$lib/components/ObservationBoard.svelte';
	import TargetSheetModal from '$lib/components/TargetSheetModal.svelte';
	import SettingsModal from '$lib/components/SettingsModal.svelte';
	import ChecksModal from '$lib/components/ChecksModal.svelte';
	import LocationsModal from '$lib/components/LocationsModal.svelte';
	import HorizonEditor from '$lib/components/HorizonEditor.svelte';
</script>

<div class="flex h-full w-full bg-[#121214] overflow-hidden">
	
	<!-- 1. BARRE LATÉRALE (GAUCHE) -->
	<Sidebar />

	<!-- 2. CONTENU PRINCIPAL (DROITE) -->
	<!-- Fiche d'une cible : toute la partie droite défile ; les autres onglets gèrent leur propre défilement -->
	<main class="flex-1 h-full flex flex-col bg-[#121214] p-8 space-y-6 overflow-y-auto {appState.leftTab === 'observations' || appState.leftTab === 'tonight' ? 'xl:overflow-hidden' : ''}">
		{#if appState.leftTab === 'observations'}
			<!-- Toutes les observations, en cartes (onglet Observations) -->
			<ObservationBoard />

		{:else if appState.leftTab === 'tonight'}
			<!-- Planification d'une nuit (onglet Cette nuit) -->
			<TonightView />

		{:else if appState.activeTarget}
			
			<!-- Fiche d'identité fixe -->
			<TargetCard />

			<!-- Les 14 prochaines nuits de la cible (pas pendant sa modification) -->
			{#if !appState.isEditingTarget}
				<NextNights target={appState.activeTarget} />
			{/if}

			<!-- Historique des observations (toujours visible, la modal se place par-dessus) -->
			<div
				class="bg-[#161619] border border-[#2a2a2d] rounded-xl p-6 shadow-2xl flex flex-col shrink-0"
				class:opacity-30={appState.isEditingTarget}
				class:pointer-events-none={appState.isEditingTarget}
			>
				<ObservationHistory />
			</div>

		{:else}
			<!-- Écran d'accueil vide -->
			<div class="h-full w-full flex flex-col justify-center items-center p-8 opacity-40">
				<span class="text-6xl mb-4">🌌</span>
				<p class="text-sm">Sélectionnez ou créez un objet céleste pour commencer</p>
			</div>
		{/if}
	</main>

</div>

<!-- 3. MODALES (OVERLAY) -->
<MapModal />
<ReportModal />
<CsvModal />
<ShareModal />
<ObservationDetail />
<LocationsModal />
<LocationModal />
<TargetSheetModal />
<SettingsModal />
<ChecksModal />
<HorizonEditor />
<script module lang="ts">
	import type { ReportOptions } from '$lib/reportData';

	// Les choix sont retenus d'une fois sur l'autre, même après avoir fermé l'app
	const OPTIONS_KEY = 'allnightlong.reportOptions';
	const DEFAULTS: ReportOptions = { style: 'a', paper: 'a4', showLocation: true, allImages: true, detail: 'summary' };

	function rememberedOptions(): ReportOptions {
		try {
			const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}');
			return { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
		} catch {
			return { ...DEFAULTS };
		}
	}

	let options = $state<ReportOptions>(rememberedOptions());
</script>

<script lang="ts">
	import { save as saveDialog, message } from '@tauri-apps/plugin-dialog';
	import { appState } from '$lib/state.svelte';
	import { observationReport, observationsInPeriod, periodReport, periodTitle, targetReport } from '$lib/reportData';

	// Fiche PDF d'une observation ou dossier d'une cible : options à gauche, aperçu du PDF (lecteur de
	// WebView2) à droite.

	let request = $derived(appState.reportRequest);
	let heading = $derived(
		!request ? '' :
		request.kind === 'observation'
			? `Fiche PDF — ${appState.observationTargetNames(request.obs) || 'Observation'}`
			: request.kind === 'target'
				? `Dossier PDF — ${request.target.name}`
				: `Carnet PDF — ${periodTitle(request.from, request.to)}`
	);

	// Années qui ont des observations, pour choisir la période d'un clic
	let years = $derived([...new Set(appState.observations.map(o => String(o.start ?? '').slice(0, 4)).filter(Boolean))].sort().reverse());
	let periodCount = $derived(request?.kind === 'period' ? observationsInPeriod(request.from, request.to).length : 0);

	let allPeriod = $derived(request?.kind === 'period' && !request.from && !request.to);

	function setPeriod(from: string, to: string) {
		if (request?.kind === 'period') appState.reportRequest = { kind: 'period', from, to };
	}

	function buildData(current: ReportOptions) {
		if (!request) throw new Error('Aucun document');
		if (request.kind === 'observation') return observationReport(request.obs, current);
		if (request.kind === 'target') return targetReport(request.target, current);
		return periodReport(request.from, request.to, current);
	}
	let pdfUrl = $state<string | null>(null);
	let error = $state('');
	let busy = $state(false);
	let saving = $state(false);
	// Seule la dernière compilation demandée s'affiche
	let generation = 0;

	const STYLES: { value: ReportOptions['style']; label: string; hint: string }[] = [
		{ value: 'a', label: 'A · Carnet classique', hint: 'Petite photo à côté des données, police à empattements.' },
		{ value: 'b', label: 'B · Fiche technique', hint: 'Bandeau, cases de chiffres et graphique de hauteur en première page.' },
		{ value: 'c', label: 'C · Magazine', hint: 'Grande photo recadrée avec le titre, chiffres-clés.' }
	];

	const DETAILS: { value: ReportOptions['detail']; label: string; hint: string }[] = [
		{ value: 'summary', label: 'Résumé', hint: 'Photo, capture, notes, cibles et vignettes : une page par observation.' },
		{ value: 'full', label: 'Complet', hint: "Tout ce que sait l'app : hauteurs, nuit, météo heure par heure, calage des images." }
	];

	$effect(() => {
		const current = JSON.stringify(options);
		try { localStorage.setItem(OPTIONS_KEY, current); } catch { /* stockage indisponible */ }
	});

	const PAPERS: { value: ReportOptions['paper']; label: string }[] = [
		{ value: 'a4', label: 'A4' },
		{ value: 'a5', label: 'A5 (carnet)' }
	];

	$effect(() => {
		if (!request) return;
		const kind = request.kind;
		// Dates lues ici pour que l'aperçu suive la période
		if (request.kind === 'period') void [request.from, request.to];
		const current = { ...options };
		const id = ++generation;
		busy = true;
		const timer = setTimeout(async () => {
			try {
				const blob = await appState.reportPdf(kind, await buildData(current));
				if (id !== generation) return;
				if (pdfUrl) URL.revokeObjectURL(pdfUrl);
				pdfUrl = URL.createObjectURL(blob);
				error = '';
			} catch (err) {
				if (id === generation) error = err instanceof TypeError ? 'Le serveur local ne répond pas.' : (err as Error).message;
			} finally {
				if (id === generation) busy = false;
			}
		}, 150);
		return () => clearTimeout(timer);
	});

	function close() {
		if (pdfUrl) URL.revokeObjectURL(pdfUrl);
		pdfUrl = null;
		error = '';
		appState.closeReport();
	}

	// « 2026-03-02 M 42 - M 43.pdf », « Dossier M 42.pdf » : caractères interdits sous Windows retirés
	function defaultName() {
		const base = request?.kind === 'observation'
			? `${(request.obs.start ?? '').slice(0, 10)} ${appState.observationTargetNames(request.obs) || 'Observation'}`
			: request?.kind === 'target'
				? `Dossier ${request.target.name}`
				: `Carnet ${request ? periodTitle(request.from, request.to) : ''}`;
		return base.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ') + '.pdf';
	}

	async function savePdf() {
		const path = await saveDialog({ defaultPath: defaultName(), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
		if (!path || !request) return;
		saving = true;
		try {
			await appState.saveReportPdf(request.kind, await buildData({ ...options }), path);
		} catch (err) {
			await message((err as Error).message, { title: 'Fiche PDF non enregistrée', kind: 'error' });
		} finally {
			saving = false;
		}
	}
</script>

<svelte:window onkeydown={(e) => request && e.key === 'Escape' && close()} />

{#if request}
	<div class="fixed inset-0 bg-black/85 backdrop-blur-md z-70 flex items-center justify-center p-8">
		<div class="bg-[#161618] border border-[#333] rounded-xl w-full h-full max-w-7xl flex flex-col overflow-hidden shadow-2xl">
			<div class="h-14 border-b border-[#333] bg-[#1a1a1d] px-6 flex items-center justify-between shrink-0 select-none">
				<h2 class="text-sm font-bold uppercase tracking-widest text-white truncate">
					{heading}
				</h2>
				<div class="flex items-center gap-2">
					<button onclick={savePdf} disabled={saving || busy || !!error} class="btn-primary text-xs">
						{saving ? 'Enregistrement…' : 'Enregistrer le PDF…'}
					</button>
					<button
						onclick={close}
						title="Fermer"
						class="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-surface-800 text-surface-400 hover:text-white transition-colors text-lg ml-2"
					>✕</button>
				</div>
			</div>

			<div class="flex-1 flex min-h-0">
				<aside class="w-64 shrink-0 border-r border-[#333] p-5 space-y-6 overflow-y-auto text-sm">
					{#if request.kind === 'period'}
						<section>
							<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Période</h3>
							<div class="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
								<label for="report-from" class="text-xs text-surface-400">Du</label>
								<input id="report-from" type="date" class="form-input text-xs" value={request.from} onchange={(e) => setPeriod(e.currentTarget.value, request.kind === 'period' ? request.to : '')} />
								<label for="report-to" class="text-xs text-surface-400">Au</label>
								<input id="report-to" type="date" class="form-input text-xs" value={request.to} onchange={(e) => setPeriod(request.kind === 'period' ? request.from : '', e.currentTarget.value)} />
							</div>
							<div class="flex flex-wrap gap-1.5 mt-2">
								{#each years as year (year)}
									{@const selected = request.from === `${year}-01-01` && request.to === `${year}-12-31`}
									<button type="button" onclick={() => setPeriod(`${year}-01-01`, `${year}-12-31`)} aria-pressed={selected}
										class="text-xs rounded px-2 py-0.5 border-2 {selected ? 'border-indigo-400 font-bold text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}">{selected ? '✓ ' : ''}{year}</button>
								{/each}
								<button type="button" onclick={() => setPeriod('', '')} aria-pressed={allPeriod}
									class="text-xs rounded px-2 py-0.5 border-2 {allPeriod ? 'border-indigo-400 font-bold text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}">{allPeriod ? '✓ ' : ''}Tout</button>
							</div>
							<p class="text-[11px] text-surface-500 mt-1.5">{periodCount} observation{periodCount > 1 ? 's' : ''} sur la période.</p>
						</section>
					{/if}
					<section>
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Style</h3>
						<div class="flex flex-col gap-1.5">
							{#each STYLES as item (item.value)}
								{@const selected = options.style === item.value}
								<button
									type="button"
									onclick={() => (options.style = item.value)}
									aria-pressed={selected}
									class="text-left rounded-lg px-3 py-1.5 border-2 {selected ? 'border-indigo-400 bg-[#1e1e21] text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}"
								>
									<span class:font-bold={selected}>{selected ? '✓ ' : ''}{item.label}</span>
									<span class="block text-[11px] text-surface-500">{item.hint}</span>
								</button>
							{/each}
						</div>
					</section>

					<section>
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Contenu</h3>
						<div class="flex flex-col gap-1.5">
							{#each DETAILS as item (item.value)}
								{@const selected = options.detail === item.value}
								<button
									type="button"
									onclick={() => (options.detail = item.value)}
									aria-pressed={selected}
									class="text-left rounded-lg px-3 py-1.5 border-2 {selected ? 'border-indigo-400 bg-[#1e1e21] text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}"
								>
									<span class:font-bold={selected}>{selected ? '✓ ' : ''}{item.label}</span>
									<span class="block text-[11px] text-surface-500">{item.hint}</span>
								</button>
							{/each}
						</div>
					</section>

					<section>
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Format</h3>
						<div class="flex flex-col gap-1.5">
							{#each PAPERS as paper (paper.value)}
								{@const selected = options.paper === paper.value}
								<button
									type="button"
									onclick={() => (options.paper = paper.value)}
									aria-pressed={selected}
									class="text-left rounded-lg px-3 py-1.5 border-2 {selected ? 'border-indigo-400 bg-[#1e1e21] font-bold text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}"
								>
									{selected ? '✓ ' : ''}{paper.label}
								</button>
							{/each}
						</div>
					</section>

					<section class="space-y-2">
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Options</h3>
						<label class="flex items-start gap-2 cursor-pointer">
							<input type="checkbox" bind:checked={options.showLocation} class="mt-0.5" />
							<span>Afficher le lieu<span class="block text-[11px] text-surface-500">Nom et coordonnées ; à décocher si le PDF doit circuler.</span></span>
						</label>
						<label class="flex items-start gap-2 cursor-pointer">
							<input type="checkbox" bind:checked={options.allImages} class="mt-0.5" />
							<span>Vignettes de toutes les images<span class="block text-[11px] text-surface-500">Sinon, la photo principale seule.</span></span>
						</label>
					</section>
				</aside>

				<div class="flex-1 relative bg-[#2a2a2e]">
					{#if error}
						<div class="absolute inset-0 flex items-center justify-center p-8">
							<p class="text-sm text-red-300 max-w-lg whitespace-pre-wrap">⚠ {error}</p>
						</div>
					{:else if pdfUrl}
						<iframe src={pdfUrl} title="Aperçu de la fiche PDF" class="w-full h-full border-0"></iframe>
					{/if}
					{#if busy}
						<div class="absolute top-3 right-6 text-xs bg-black/70 text-surface-200 px-3 py-1 rounded">Mise en page…</div>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<script module lang="ts">
	import type { CsvOptions } from '$lib/csvData';

	// Les choix sont retenus d'une fois sur l'autre, même après avoir fermé l'app
	const OPTIONS_KEY = 'allnightlong.csvOptions';
	const DEFAULTS: CsvOptions = { separator: 'semicolon', showCoordinates: true };

	function rememberedOptions(): CsvOptions {
		try {
			const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}');
			return { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
		} catch {
			return { ...DEFAULTS };
		}
	}

	let options = $state<CsvOptions>(rememberedOptions());
</script>

<script lang="ts">
	import { save as saveDialog, message } from '@tauri-apps/plugin-dialog';
	import { appState } from '$lib/state.svelte';
	import { csvTable, type CsvValue } from '$lib/csvData';
	import { periodTitle } from '$lib/reportData';
	import PeriodPicker from '$lib/components/PeriodPicker.svelte';

	// Tableau CSV des observations d'une période : options à gauche, aperçu des premières lignes à droite.

	const PREVIEW_ROWS = 30;

	let request = $derived(appState.csvRequest);
	let table = $state<{ columns: string[]; rows: CsvValue[][]; count: number } | null>(null);
	let error = $state('');
	let busy = $state(false);
	let saving = $state(false);
	let generation = 0;

	const SEPARATORS: { value: CsvOptions['separator']; label: string; hint: string }[] = [
		{ value: 'semicolon', label: 'Excel en français', hint: '« ; » entre les colonnes, virgule décimale.' },
		{ value: 'comma', label: 'International', hint: '« , » entre les colonnes, point décimal (LibreOffice en anglais, Google Sheets, scripts).' }
	];

	$effect(() => {
		const current = JSON.stringify(options);
		try { localStorage.setItem(OPTIONS_KEY, current); } catch { /* stockage indisponible */ }
	});

	$effect(() => {
		if (!request) return;
		const { from, to } = request;
		const current = { ...options };
		const id = ++generation;
		busy = true;
		csvTable(from, to, current)
			.then(result => {
				if (id !== generation) return;
				table = result;
				error = '';
			})
			.catch(err => {
				if (id === generation) error = (err as Error).message;
			})
			.finally(() => {
				if (id === generation) busy = false;
			});
	});

	function close() {
		table = null;
		error = '';
		appState.closeCsvExport();
	}

	function setPeriod(from: string, to: string) {
		appState.csvRequest = { from, to };
	}

	// Aperçu : nombres écrits comme dans le fichier
	function cell(value: CsvValue) {
		if (value === null || value === undefined) return '';
		if (typeof value === 'number') return options.separator === 'semicolon' ? String(value).replace('.', ',') : String(value);
		return value;
	}

	async function saveCsv() {
		if (!request || !table) return;
		const name = `Observations ${periodTitle(request.from, request.to)}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
		const path = await saveDialog({ defaultPath: `${name}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] });
		if (!path) return;
		saving = true;
		try {
			await appState.saveCsv({ path, columns: table.columns, rows: table.rows, separator: options.separator });
		} catch (err) {
			await message((err as Error).message, { title: 'Tableau CSV non enregistré', kind: 'error' });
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
					Tableau CSV — {periodTitle(request.from, request.to)}
				</h2>
				<div class="flex items-center gap-2">
					<button onclick={saveCsv} disabled={saving || busy || !!error || !table?.rows.length} class="btn-primary text-xs">
						{saving ? 'Enregistrement…' : 'Enregistrer le CSV…'}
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
					<PeriodPicker from={request.from} to={request.to} onchange={setPeriod} idPrefix="csv" />

					<section>
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Format</h3>
						<div class="flex flex-col gap-1.5">
							{#each SEPARATORS as item (item.value)}
								{@const selected = options.separator === item.value}
								<button
									type="button"
									onclick={() => (options.separator = item.value)}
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
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Options</h3>
						<label class="flex items-start gap-2 cursor-pointer">
							<input type="checkbox" bind:checked={options.showCoordinates} class="mt-0.5" />
							<span>Coordonnées du lieu<span class="block text-[11px] text-surface-500">Latitude, longitude et altitude ; le nom du lieu reste. À décocher si le tableau doit circuler.</span></span>
						</label>
					</section>

					<p class="text-[11px] text-surface-500">
						Une ligne par observation et par cible. L'intégration est celle du champ : une observation de deux cibles la compte pour chacune.
					</p>
				</aside>

				<div class="flex-1 min-w-0 flex flex-col">
					<div class="px-5 py-2 text-xs text-surface-400 border-b border-[#333] shrink-0">
						{#if busy}
							Préparation…
						{:else if table}
							{table.rows.length} ligne{table.rows.length > 1 ? 's' : ''} ({table.count} observation{table.count > 1 ? 's' : ''}), {table.columns.length} colonnes{table.rows.length > PREVIEW_ROWS ? ` · aperçu des ${PREVIEW_ROWS} premières lignes` : ''}
						{/if}
					</div>
					<div class="flex-1 overflow-auto">
						{#if error}
							<p class="p-8 text-sm text-red-300">⚠ {error}</p>
						{:else if table && table.rows.length === 0}
							<p class="p-8 text-sm text-surface-400">Aucune observation sur cette période.</p>
						{:else if table}
							<table class="text-xs border-collapse">
								<thead class="sticky top-0 bg-[#1e1e21]">
									<tr>
										{#each table.columns as column, i (i)}
											<th class="text-left font-semibold text-surface-300 px-2 py-1.5 border-b border-[#333] whitespace-nowrap">{column}</th>
										{/each}
									</tr>
								</thead>
								<tbody>
									{#each table.rows.slice(0, PREVIEW_ROWS) as row, r (r)}
										<tr class="border-b border-[#26262a]">
											{#each row as value, c (c)}
												<td class="px-2 py-1 whitespace-nowrap max-w-64 truncate {typeof value === 'number' ? 'text-right tabular-nums' : ''}" title={typeof value === 'string' && value.length > 40 ? value : undefined}>{cell(value)}</td>
											{/each}
										</tr>
									{/each}
								</tbody>
							</table>
						{/if}
					</div>
				</div>
			</div>
		</div>
	</div>
{/if}

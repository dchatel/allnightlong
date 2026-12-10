<script lang="ts">
	import { appState, applyFontScale } from '$lib/state.svelte';
	import { fade } from 'svelte/transition';
	import { open } from '@tauri-apps/plugin-dialog';

	let imagesFolder = $state('');
	let weatherMarginHours = $state(1);
	let fontScale = $state(100);
	let saving = $state(false);

	const FONT_CHOICES = [
		{ value: 90, label: 'Petit' },
		{ value: 100, label: 'Normal' },
		{ value: 115, label: 'Grand' },
		{ value: 130, label: 'Très grand' }
	];

	// Copie de travail à chaque ouverture
	$effect(() => {
		if (appState.showSettings) {
			imagesFolder = appState.settings.imagesFolder;
			weatherMarginHours = appState.settings.weatherMarginHours;
			fontScale = appState.settings.fontScale;
		}
	});

	async function browse() {
		const folder = await open({
			directory: true,
			multiple: false,
			title: 'Dossier qui contient vos images',
			defaultPath: imagesFolder || undefined
		});
		if (typeof folder === 'string') imagesFolder = folder;
	}

	// Aperçu immédiat ; « Annuler » revient à la taille enregistrée
	function chooseFontScale(value: number) {
		fontScale = value;
		applyFontScale(value);
	}

	async function save() {
		saving = true;
		await appState.saveSettings({
			imagesFolder: imagesFolder.trim(),
			weatherMarginHours: Number(weatherMarginHours),
			fontScale
		});
		saving = false;
	}

	function close() {
		if (fontScale !== appState.settings.fontScale) applyFontScale(appState.settings.fontScale);
		appState.showSettings = false;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !appState.showSettings) return;
		e.stopPropagation();
		close();
	}
</script>

<svelte:window onkeydowncapture={handleKeydown} />

{#if appState.showSettings}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div transition:fade={{ duration: 150 }} onclick={close} class="fixed inset-0 bg-black/70 backdrop-blur-sm z-60 flex items-center justify-center p-8">
		<div onclick={(e) => e.stopPropagation()} class="bg-[#161619] border border-[#333] rounded-2xl w-full max-w-2xl max-h-full flex flex-col overflow-hidden shadow-2xl">
			<div class="h-14 border-b border-[#333] bg-[#1a1a1d] px-6 flex items-center justify-between shrink-0 select-none">
				<div class="flex items-center space-x-3">
					<span class="text-xl">⚙</span>
					<h2 class="text-sm font-bold uppercase tracking-widest text-white">Réglages</h2>
				</div>
				<button
					onclick={close}
					class="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-surface-800 text-surface-400 hover:text-white transition-colors text-lg"
				>✕</button>
			</div>

			<div class="p-6 flex flex-col gap-6 overflow-y-auto">
				<section class="bg-[#1e1e21] p-4 rounded-lg border border-[#333] space-y-3">
					<span class="text-[10px] uppercase font-bold text-surface-400 block border-b border-[#333] pb-1.5">Affichage</span>
					<span id="settings-font-scale" class="block text-xs text-white font-bold">Taille du texte</span>
					<div role="radiogroup" aria-labelledby="settings-font-scale" class="grid grid-cols-4 gap-2">
						{#each FONT_CHOICES as choice (choice.value)}
							{@const selected = fontScale === choice.value}
							<button
								role="radio"
								aria-checked={selected}
								onclick={() => chooseFontScale(choice.value)}
								class="font-choice"
								class:selected
							>
								<span class="font-sample" style="font-size: {choice.value / 100 * 1.1}rem">Aa</span>
								<span class="text-[11px]">{selected ? '✓ ' : ''}{choice.label}</span>
								<span class="text-[10px] opacity-70">{choice.value} %</span>
							</button>
						{/each}
					</div>
					<p class="text-[11px] text-surface-400 leading-relaxed">
						Agrandit ou réduit tout l'affichage : le texte, les boutons et les images. Le changement se voit tout de
						suite ; il est gardé en cliquant sur « Enregistrer ».
					</p>
				</section>

				<section class="bg-[#1e1e21] p-4 rounded-lg border border-[#333] space-y-3">
					<span class="text-[10px] uppercase font-bold text-surface-400 block border-b border-[#333] pb-1.5">Images</span>
					<label for="settings-images-folder" class="block text-xs text-white font-bold">Dossier des images</label>
					<div class="flex gap-2">
						<input id="settings-images-folder" type="text" class="form-input flex-1" bind:value={imagesFolder} placeholder="Par exemple E:\Astro" />
						<button onclick={browse} class="btn-secondary text-xs whitespace-nowrap">Parcourir…</button>
					</div>
					<p class="text-[11px] text-surface-400 leading-relaxed">
						Les images ne sont jamais copiées. Celles qui se trouvent dans ce dossier sont enregistrées par leur
						emplacement <em>à l'intérieur</em> du dossier : si le dossier change de place ou de lettre de disque
						(E: devient F:), il suffit de modifier ce réglage pour que toutes les images se retrouvent.
					</p>
				</section>

				<section class="bg-[#1e1e21] p-4 rounded-lg border border-[#333] space-y-3">
					<span class="text-[10px] uppercase font-bold text-surface-400 block border-b border-[#333] pb-1.5">Météo</span>
					<div class="flex items-center gap-3">
						<label for="settings-weather-margin" class="text-xs text-white font-bold">Marge autour du créneau</label>
						<select id="settings-weather-margin" class="form-input" style="width: 6rem" bind:value={weatherMarginHours}>
							{#each [0, 1, 2, 3, 4, 5, 6] as hours (hours)}
								<option value={hours}>{hours} h</option>
							{/each}
						</select>
					</div>
					<p class="text-[11px] text-surface-400 leading-relaxed">
						La météo est récupérée sur Open-Meteo pour le créneau des observations de la nuit, élargi de cette marge
						avant et après. Les valeurs saisies ou corrigées à la main ne sont jamais écrasées.
					</p>
				</section>
			</div>

			<div class="border-t border-[#333] px-6 py-4 flex justify-end gap-2">
				<button onclick={close} class="btn-secondary text-xs">Annuler</button>
				<button onclick={save} disabled={saving} class="btn-primary text-xs disabled:opacity-40">Enregistrer</button>
			</div>
		</div>
	</div>
{/if}

<style>
	/* Le choix actif se lit sans la couleur : fond plein, bord épais, coche et texte en gras */
	.font-choice {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.15rem;
		padding: 0.5rem 0.25rem;
		border-radius: 0.5rem;
		border: 1px solid #333;
		background: #161619;
		color: #a1a1aa;
		transition: background-color 0.15s, border-color 0.15s;
	}
	.font-choice:hover {
		border-color: #71717a;
		color: white;
	}
	.font-choice.selected {
		border: 2px solid white;
		background: #3f3f46;
		color: white;
		font-weight: 700;
	}
	.font-sample {
		line-height: 1.2;
		font-weight: 700;
	}
</style>

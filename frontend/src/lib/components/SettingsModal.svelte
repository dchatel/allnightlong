<script lang="ts">
	import { appState, applyFontScale, type AutoBackupFrequency } from '$lib/state.svelte';
	import { fade } from 'svelte/transition';
	import { untrack } from 'svelte';
	import { open } from '@tauri-apps/plugin-dialog';

	let imagesFolder = $state('');
	let weatherMarginHours = $state(1);
	let fontScale = $state(100);
	let autoBackupEnabled = $state(false);
	let autoBackupFolder = $state('');
	let autoBackupFrequency = $state<AutoBackupFrequency>('daily');
	let autoBackupKeep = $state(10);
	let saving = $state(false);
	let backingUp = $state(false);
	let backupNowMessage = $state('');

	const FREQUENCY_CHOICES: { value: AutoBackupFrequency; label: string }[] = [
		{ value: 'close', label: "À chaque fermeture de l'app" },
		{ value: 'daily', label: 'Une fois par jour' },
		{ value: 'weekly', label: 'Une fois par semaine' }
	];
	const KEEP_CHOICES = [5, 10, 20, 50];

	// "2026-12-10 22:14:05" → "le 10/12/2026 à 22:14"
	function formatBackupDate(value: string) {
		const [date, time] = value.split(' ');
		const [year, month, day] = date.split('-');
		return `le ${day}/${month}/${year} à ${time.slice(0, 5)}`;
	}

	const FONT_CHOICES = [
		{ value: 90, label: 'Petit' },
		{ value: 100, label: 'Normal' },
		{ value: 115, label: 'Grand' },
		{ value: 130, label: 'Très grand' }
	];

	// Copie de travail à chaque ouverture (et seulement là : relire les réglages après
	// « Sauvegarder maintenant » ne doit pas effacer ce qui est en cours de saisie)
	$effect(() => {
		if (appState.showSettings) {
			untrack(() => {
				const settings = appState.settings;
				imagesFolder = settings.imagesFolder;
				weatherMarginHours = settings.weatherMarginHours;
				fontScale = settings.fontScale;
				autoBackupEnabled = settings.autoBackupEnabled;
				autoBackupFolder = settings.autoBackupFolder;
				autoBackupFrequency = settings.autoBackupFrequency;
				autoBackupKeep = settings.autoBackupKeep;
				backupNowMessage = '';
			});
		}
	});

	async function browseBackupFolder() {
		const folder = await open({
			directory: true,
			multiple: false,
			title: 'Dossier où ranger les sauvegardes',
			defaultPath: autoBackupFolder || undefined
		});
		if (typeof folder === 'string') autoBackupFolder = folder;
	}

	async function backupNow() {
		backingUp = true;
		backupNowMessage = '';
		const result = await appState.runAutoBackup('now', autoBackupFolder.trim(), Number(autoBackupKeep));
		if (result?.status === 'done') backupNowMessage = '✓ Copie faite.';
		backingUp = false;
	}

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
			fontScale,
			autoBackupEnabled,
			autoBackupFolder: autoBackupFolder.trim(),
			autoBackupFrequency,
			autoBackupKeep: Number(autoBackupKeep)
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

				<section class="bg-[#1e1e21] p-4 rounded-lg border border-[#333] space-y-3">
					<span class="text-[10px] uppercase font-bold text-surface-400 block border-b border-[#333] pb-1.5">Sauvegarde automatique</span>
					<label class="flex items-center gap-2 text-xs text-white font-bold cursor-pointer select-none">
						<input type="checkbox" class="w-4 h-4" bind:checked={autoBackupEnabled} />
						Sauvegarder la base automatiquement
					</label>

					<div class="space-y-3" class:opacity-50={!autoBackupEnabled}>
						<label for="settings-backup-folder" class="block text-xs text-white font-bold">Dossier des sauvegardes</label>
						<div class="flex gap-2">
							<input
								id="settings-backup-folder"
								type="text"
								class="form-input flex-1"
								bind:value={autoBackupFolder}
								placeholder="Par exemple un dossier OneDrive ou une clé USB"
							/>
							<button onclick={browseBackupFolder} class="btn-secondary text-xs whitespace-nowrap">Parcourir…</button>
						</div>

						<div class="flex flex-wrap items-center gap-x-6 gap-y-2">
							<div class="flex items-center gap-3">
								<label for="settings-backup-frequency" class="text-xs text-white font-bold">Quand</label>
								<select id="settings-backup-frequency" class="form-input" bind:value={autoBackupFrequency}>
									{#each FREQUENCY_CHOICES as choice (choice.value)}
										<option value={choice.value}>{choice.label}</option>
									{/each}
								</select>
							</div>
							<div class="flex items-center gap-3">
								<label for="settings-backup-keep" class="text-xs text-white font-bold">Copies gardées</label>
								<select id="settings-backup-keep" class="form-input" style="width: 6rem" bind:value={autoBackupKeep}>
									{#each KEEP_CHOICES as keep (keep)}
										<option value={keep}>{keep}</option>
									{/each}
								</select>
							</div>
						</div>
					</div>

					<div class="flex flex-wrap items-center gap-3">
						<button
							onclick={backupNow}
							disabled={backingUp || !autoBackupFolder.trim()}
							class="btn-secondary text-xs whitespace-nowrap disabled:opacity-40"
						>{backingUp ? 'Copie en cours…' : 'Sauvegarder maintenant'}</button>
						<span class="text-[11px] text-surface-300">
							{#if backupNowMessage}
								<strong class="text-white">{backupNowMessage}</strong>
							{/if}
							Dernière sauvegarde :
							{appState.settings.autoBackupLast ? formatBackupDate(appState.settings.autoBackupLast) : 'aucune pour l’instant'}
						</span>
					</div>

					{#if appState.settings.autoBackupError}
						<p class="text-[11px] text-white bg-[#3a2a12] border border-[#a16207] rounded p-2 leading-relaxed">
							<strong>⚠ Dernier échec :</strong>
							{appState.settings.autoBackupError}
						</p>
					{/if}

					<p class="text-[11px] text-surface-400 leading-relaxed">
						Une copie de la base est rangée dans ce dossier. « Une fois par jour » : à la première ouverture de la
						journée, ou à la fermeture. Au-delà du nombre de copies choisi, les plus anciennes sont supprimées. Les
						images ne sont pas incluses : la base ne contient que leur emplacement.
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

<script lang="ts">
	import { appState, applyFontScale, formatBytes, type ArchiveInfo, type AutoBackupFrequency, type ViewerDensity } from '$lib/state.svelte';
	import { fade } from 'svelte/transition';
	import { untrack } from 'svelte';
	import { ask, open, save as saveDialog } from '@tauri-apps/plugin-dialog';
	import { getVersion } from '@tauri-apps/api/app';
	import AstrometrySettings from './AstrometrySettings.svelte';

	let imagesFolder = $state('');
	let weatherMarginHours = $state(1);
	let fontScale = $state(100);
	let autoBackupEnabled = $state(false);
	let autoBackupFolder = $state('');
	let autoBackupFrequency = $state<AutoBackupFrequency>('daily');
	let autoBackupKeep = $state(10);
	let planTwilight = $state<'astro' | 'nautical'>('astro');
	let planMoonNew = $state(15);
	let planMoonFull = $state(60);
	let planTimeZone = $state<'local' | 'utc'>('local');
	let planEventsMonths = $state(3);
	let viewerAnnotations = $state(true);
	let viewerDensity = $state<ViewerDensity>('normal');
	let saving = $state(false);

	// --- Sections ---
	type SectionKey = 'display' | 'images' | 'weather' | 'planning' | 'astrometry' | 'backup' | 'about';
	const SECTIONS: { key: SectionKey; label: string }[] = [
		{ key: 'display', label: 'Affichage' },
		{ key: 'images', label: 'Images' },
		{ key: 'weather', label: 'Météo' },
		{ key: 'planning', label: 'Planification' },
		{ key: 'astrometry', label: 'Astrométrie' },
		{ key: 'backup', label: 'Sauvegarde' },
		{ key: 'about', label: 'À propos' }
	];
	const SECTION_STORAGE = 'allnightlong.settingsSection';
	function rememberedSection(): SectionKey {
		try {
			const value = localStorage.getItem(SECTION_STORAGE);
			return SECTIONS.some(s => s.key === value) ? (value as SectionKey) : 'display';
		} catch {
			return 'display';
		}
	}
	// La fenêtre rouvre la dernière section consultée
	let section = $state<SectionKey>(rememberedSection());
	function chooseSection(key: SectionKey) {
		section = key;
		try { localStorage.setItem(SECTION_STORAGE, key); } catch { /* stockage indisponible */ }
	}
	// Flèches haut / bas dans la liste des sections
	function navKeydown(e: KeyboardEvent) {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		e.preventDefault();
		const i = SECTIONS.findIndex(s => s.key === section);
		const next = SECTIONS[(i + (e.key === 'ArrowDown' ? 1 : SECTIONS.length - 1)) % SECTIONS.length].key;
		chooseSection(next);
		document.getElementById(`settings-tab-${next}`)?.focus();
	}

	let appVersion = $state('');
	getVersion().then(v => (appVersion = v)).catch(() => {});

	const CREDITS = [
		{ name: 'OpenNGC', role: 'catalogue des objets du ciel profond (Mattia Verga)', license: 'CC BY-SA 4.0' },
		{ name: 'Open-Meteo', role: 'météo passée et prévisions', license: 'CC BY 4.0' },
		{ name: 'Astronomy Engine', role: 'éphémérides du Soleil et de la Lune (Don Cross)', license: 'MIT' },
		{ name: 'Aladin Lite', role: 'cartes du ciel et superposition des images (CDS, Strasbourg)', license: 'GPL 3' },
		{ name: 'Typst', role: 'mise en page des PDF', license: 'Apache 2.0' },
		{ name: 'Libertinus', role: 'police des PDF', license: 'SIL OFL 1.1' }
	];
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

	// Copie de travail des réglages enregistrés
	function copySettings() {
		const settings = appState.settings;
		imagesFolder = settings.imagesFolder;
		weatherMarginHours = settings.weatherMarginHours;
		fontScale = settings.fontScale;
		autoBackupEnabled = settings.autoBackupEnabled;
		autoBackupFolder = settings.autoBackupFolder;
		autoBackupFrequency = settings.autoBackupFrequency;
		autoBackupKeep = settings.autoBackupKeep;
		planTwilight = settings.planTwilight;
		planMoonNew = settings.planMoonNew;
		planMoonFull = settings.planMoonFull;
		planTimeZone = settings.planTimeZone;
		planEventsMonths = settings.planEventsMonths;
		viewerAnnotations = settings.viewerAnnotations;
		viewerDensity = settings.viewerDensity;
	}

	// À chaque ouverture (et seulement là : relire les réglages après
	// « Sauvegarder maintenant » ne doit pas effacer ce qui est en cours de saisie)
	$effect(() => {
		if (appState.showSettings) {
			untrack(() => {
				copySettings();
				// Ouverte pour une section précise (depuis l'éditeur d'image, par exemple)
				const requested = appState.settingsSectionRequest;
				if (requested && SECTIONS.some(s => s.key === requested)) chooseSection(requested as SectionKey);
				appState.settingsSectionRequest = null;
				backupNowMessage = '';
				archiveMessage = '';
				restoreCandidate = null;
				// L'échec d'une archive précédente ne reste pas affiché ; une archive en cours, si
				if (appState.archiveJob?.status !== 'running') appState.archiveJob = null;
			});
		}
	});

	// Sections dont le formulaire diffère des réglages enregistrés
	let dirty = $derived.by(() => {
		const saved = appState.settings;
		return {
			display: fontScale !== saved.fontScale,
			images: imagesFolder.trim() !== saved.imagesFolder || viewerAnnotations !== saved.viewerAnnotations
				|| viewerDensity !== saved.viewerDensity,
			weather: Number(weatherMarginHours) !== saved.weatherMarginHours,
			planning: planTwilight !== saved.planTwilight || planTimeZone !== saved.planTimeZone
				|| Number(planMoonNew) !== saved.planMoonNew || Number(planMoonFull) !== saved.planMoonFull
				|| Number(planEventsMonths) !== saved.planEventsMonths,
			backup: autoBackupEnabled !== saved.autoBackupEnabled || autoBackupFolder.trim() !== saved.autoBackupFolder
				|| autoBackupFrequency !== saved.autoBackupFrequency || Number(autoBackupKeep) !== saved.autoBackupKeep,
			astrometry: false,
			about: false
		} as Record<SectionKey, boolean>;
	});

	// --- Archive complète (base + images) ---
	let archiveMessage = $state('');
	let restoreCandidate = $state<{ path: string; info: ArchiveInfo } | null>(null);
	let restoreFolder = $state('');
	let job = $derived(appState.archiveJob);
	let archiveRunning = $derived(job?.status === 'running');
	let percent = $derived(job?.total ? Math.floor(((job.done ?? 0) / job.total) * 100) : 0);

	// "2026-12-10 17:57:39" → "10/12/2026 à 17:57"
	function formatArchiveDate(value: string) {
		return value ? formatBackupDate(value).replace(/^le /, '') : '';
	}

	async function exportArchive() {
		archiveMessage = '';
		const plan = await appState.archivePlan();
		if (!plan) return;
		const missing = plan.missing.length
			? `\n\n${plan.missing.length} image${plan.missing.length > 1 ? 's' : ''} introuvable${plan.missing.length > 1 ? 's' : ''} sur le disque ne ${plan.missing.length > 1 ? 'seront' : 'sera'} pas dans l'archive :\n${plan.missing.slice(0, 5).join('\n')}${plan.missing.length > 5 ? '\n…' : ''}`
			: '';
		const confirmed = await ask(
			`L'archive contiendra la base et ${plan.images} image${plan.images > 1 ? 's' : ''}, soit environ ${formatBytes(plan.imagesBytes + plan.databaseBytes)}.${missing}`,
			{ title: 'Exporter une archive complète', kind: 'info', okLabel: 'Choisir où enregistrer…', cancelLabel: 'Annuler' }
		);
		if (!confirmed) return;
		const path = await saveDialog({
			title: "Enregistrer l'archive complète",
			defaultPath: `allnightlong-archive-${new Date().toISOString().split('T')[0]}.zip`,
			filters: [{ name: 'Archive All Night Long', extensions: ['zip'] }]
		});
		if (!path) return;
		const result = await appState.exportArchive(path);
		if (result?.status === 'done') {
			const r = result.result ?? {};
			archiveMessage = `✓ Archive créée (${formatBytes(r.bytes ?? 0)}, ${r.images ?? 0} images) : ${r.path}`;
		}
	}

	async function chooseArchiveToRestore() {
		archiveMessage = '';
		const path = await open({
			multiple: false,
			title: 'Choisir une archive complète à restaurer',
			filters: [{ name: 'Archive All Night Long', extensions: ['zip'] }]
		});
		if (typeof path !== 'string') return;
		const info = await appState.inspectArchive(path);
		if (!info) return;
		restoreCandidate = { path, info };
		restoreFolder = appState.settings.imagesFolder;
	}

	async function browseRestoreFolder() {
		const folder = await open({
			directory: true,
			multiple: false,
			title: 'Dossier où placer les images restaurées',
			defaultPath: restoreFolder || undefined
		});
		if (typeof folder === 'string') restoreFolder = folder;
	}

	async function restore() {
		if (!restoreCandidate || !restoreFolder.trim()) return;
		const result = await appState.restoreArchive(restoreCandidate.path, restoreFolder.trim());
		if (result?.status !== 'done') return;
		const r = result.result ?? {};
		restoreCandidate = null;
		// La base restaurée apporte ses propres réglages : le formulaire les reprend
		copySettings();
		applyFontScale(appState.settings.fontScale);
		archiveMessage =
			`✓ Archive restaurée : ${r.observations ?? 0} observations, ${r.targets ?? 0} cibles, ` +
			`${(r.restored ?? 0) + (r.skipped ?? 0)} images` +
			(r.renamed ? ` (${r.renamed} renommée${r.renamed > 1 ? 's' : ''} : un autre fichier portait déjà ce nom)` : '') +
			`. Ancienne base gardée dans ${r.safetyCopy}`;
	}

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
			autoBackupKeep: Number(autoBackupKeep),
			planTwilight,
			planMoonNew: Number(planMoonNew),
			planMoonFull: Number(planMoonFull),
			planTimeZone,
			planEventsMonths: Number(planEventsMonths),
			viewerAnnotations,
			viewerDensity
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
		<div onclick={(e) => e.stopPropagation()} class="settings-window bg-[#161619] border border-[#333] rounded-2xl max-h-full flex flex-col overflow-hidden shadow-2xl">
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

			<div class="flex flex-1 min-h-0">
				<!-- Sections : le nom seul (et la version sous « À propos ») ; la choisie en gras, barre épaisse et ▸ -->
				<nav class="w-52 shrink-0 border-r border-[#333] bg-[#1a1a1d] py-2 overflow-y-auto" aria-label="Sections des réglages">
					<div role="tablist" aria-orientation="vertical" tabindex="-1" onkeydown={navKeydown} class="flex flex-col">
						{#each SECTIONS as item (item.key)}
							{@const active = section === item.key}
							<button
								role="tab"
								id="settings-tab-{item.key}"
								aria-selected={active}
								aria-controls="settings-panel"
								tabindex={active ? 0 : -1}
								onclick={() => chooseSection(item.key)}
								class="section-tab"
								class:section-active={active}
							>
								<span class="flex items-center gap-2">
									<span class="w-3 shrink-0">{active ? '▸' : ''}</span>
									<span class="flex-1">{item.label}</span>
									{#if dirty[item.key]}<span class="text-[10px] font-normal text-surface-300" title="Changements non enregistrés">● modifié</span>{/if}
								</span>
								{#if item.key === 'about' && appVersion}
									<span class="block pl-5 text-[10px] font-normal text-surface-400">version {appVersion}</span>
								{/if}
							</button>
						{/each}
					</div>
				</nav>

				<div id="settings-panel" role="tabpanel" aria-labelledby="settings-tab-{section}" class="flex-1 min-w-0 p-6 overflow-y-auto">
				{#if section === 'display'}
				<section class="space-y-4">
					<h3 class="section-title">Affichage</h3>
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
				{/if}

				{#if section === 'images'}
				<section class="space-y-4">
					<h3 class="section-title">Images</h3>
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

					<h4 class="subsection-title pt-2">Visionneuse</h4>
					<label class="flex items-center gap-2 text-xs text-white font-bold cursor-pointer select-none">
						<input type="checkbox" class="w-4 h-4" bind:checked={viewerAnnotations} />
						Annoter les images calées à l'ouverture
					</label>
					<div class="flex items-center gap-3">
						<label for="settings-viewer-density" class="text-xs text-white font-bold">Densité des annotations</label>
						<select id="settings-viewer-density" class="form-input" style="width: 16rem" bind:value={viewerDensity}>
							<option value="low">Peu d'étiquettes</option>
							<option value="normal">Normale</option>
							<option value="high">Beaucoup d'étiquettes</option>
						</select>
					</div>
					<p class="text-[11px] text-surface-400 leading-relaxed">
						Sur une image calée, la visionneuse entoure les objets du catalogue et vos cibles. Les étiquettes vont aux
						objets les plus brillants, selon la place à l'écran : en zoomant, les objets plus faibles apparaissent. Vos
						cibles sont toujours nommées. Le bouton « Annotations » (touche A) les affiche ou les masque à tout moment.
					</p>
				</section>
				{/if}

				{#if section === 'weather'}
				<section class="space-y-4">
					<h3 class="section-title">Météo</h3>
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
				{/if}

				{#if section === 'planning'}
				<section class="space-y-4">
					<h3 class="section-title">Planification</h3>
					<div class="flex items-center gap-3">
						<label for="settings-plan-twilight" class="text-xs text-white font-bold">Nuit utile</label>
						<select id="settings-plan-twilight" class="form-input" style="width: 16rem" bind:value={planTwilight}>
							<option value="astro">Nuit astronomique (Soleil sous −18°)</option>
							<option value="nautical">Dès la nuit nautique (Soleil sous −12°)</option>
						</select>
					</div>
					<div class="flex items-center gap-3">
						<label for="settings-plan-time" class="text-xs text-white font-bold">Heures affichées</label>
						<select id="settings-plan-time" class="form-input" style="width: 16rem" bind:value={planTimeZone}>
							<option value="local">Heure locale (celle de l'ordinateur)</option>
							<option value="utc">Temps universel (TU)</option>
						</select>
					</div>
					<div class="flex items-center gap-3">
						<label for="settings-plan-events" class="text-xs text-white font-bold">Événements à venir</label>
						<select id="settings-plan-events" class="form-input" style="width: 16rem" bind:value={planEventsMonths}>
							<option value={1}>Le mois qui vient</option>
							<option value={3}>Les 3 prochains mois</option>
							<option value={6}>Les 6 prochains mois</option>
							<option value={12}>L'année qui vient</option>
						</select>
					</div>
					<div class="flex items-center gap-3 flex-wrap">
						<span class="text-xs text-white font-bold">Distance minimale à la Lune</span>
						<label class="text-xs text-surface-300 flex items-center gap-1.5">
							nouvelle Lune
							<input type="number" min="0" max="90" step="5" class="form-input" style="width: 4.5rem" bind:value={planMoonNew} /> °
						</label>
						<label class="text-xs text-surface-300 flex items-center gap-1.5">
							pleine Lune
							<input type="number" min="0" max="120" step="5" class="form-input" style="width: 4.5rem" bind:value={planMoonFull} /> °
						</label>
					</div>
					<p class="text-[11px] text-surface-400 leading-relaxed">
						Entre les deux, la distance exigée suit l'illumination de la Lune. Avec un filtre à bande étroite,
						baissez la valeur de la pleine Lune (30° environ) ; à 0°, la Lune n'est plus prise en compte.
					</p>
				</section>
				{/if}

				{#if section === 'astrometry'}
					<AstrometrySettings />
				{/if}

				{#if section === 'backup'}
				<section class="space-y-4">
					<h3 class="section-title">Sauvegarde</h3>
					<h4 class="subsection-title">Sauvegarde automatique <span class="font-normal text-surface-400">(base seule)</span></h4>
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
						images ne sont pas incluses : la base ne contient que leur emplacement (l’archive complète, ci-dessous, les contient).
					</p>

					<div class="border-t border-[#333] pt-4 space-y-3">
						<h4 class="subsection-title">Archive complète <span class="font-normal text-surface-400">(base et images)</span></h4>
						<div class="flex flex-wrap gap-2">
							<button onclick={exportArchive} disabled={archiveRunning} class="btn-secondary text-xs disabled:opacity-40">Exporter une archive complète…</button>
							<button onclick={chooseArchiveToRestore} disabled={archiveRunning} class="btn-secondary text-xs disabled:opacity-40">Restaurer une archive…</button>
						</div>

						{#if restoreCandidate}
							{@const info = restoreCandidate.info}
							<div class="border border-[#a16207] bg-[#3a2a12] rounded p-3 space-y-2 text-[11px] text-white leading-relaxed">
								<p>
									<strong>Archive du {formatArchiveDate(info.createdAt)}</strong>{#if info.appVersion} (version {info.appVersion}){/if} :
									{info.counts.observations ?? 0} observations, {info.counts.targets ?? 0} cibles,
									{info.images} images ({formatBytes(info.imagesBytes)}).
								</p>
								<p><strong>⚠ La base actuelle sera remplacée</strong> par celle de l'archive, réglages compris. Une copie de sécurité de la base actuelle est faite avant.</p>
								<label for="settings-restore-folder" class="block font-bold">Placer les images dans</label>
								<div class="flex gap-2">
									<input id="settings-restore-folder" type="text" class="form-input flex-1" bind:value={restoreFolder} placeholder="Par exemple E:\Astro" />
									<button onclick={browseRestoreFolder} class="btn-secondary text-xs whitespace-nowrap">Parcourir…</button>
								</div>
								<p class="text-surface-300">
									Ce dossier devient le dossier des images. Un fichier identique déjà présent est gardé ; un fichier
									différent du même nom n'est jamais écrasé (l'image restaurée prend un autre nom).
								</p>
								<div class="flex justify-end gap-2">
									<button onclick={() => (restoreCandidate = null)} disabled={archiveRunning} class="btn-secondary text-xs">Annuler</button>
									<button onclick={restore} disabled={archiveRunning || !restoreFolder.trim()} class="btn-primary text-xs disabled:opacity-40">Remplacer la base et restaurer</button>
								</div>
							</div>
						{/if}

						{#if archiveRunning && job}
							<div class="space-y-1" role="status">
								<div class="h-2 rounded bg-[#333] overflow-hidden">
									<div class="h-full bg-indigo-400 transition-all" style="width: {percent}%"></div>
								</div>
								<span class="block text-[11px] text-surface-300">
									{job.kind === 'export' ? 'Création de l’archive' : 'Restauration'} : {percent} % · {job.step}
								</span>
							</div>
						{/if}
						{#if job?.status === 'error'}
							<p class="text-[11px] text-white bg-[#3a2a12] border border-[#a16207] rounded p-2 leading-relaxed"><strong>⚠ Échec :</strong> {job.error}</p>
						{/if}
						{#if archiveMessage}
							<p class="text-[11px] text-white font-bold break-all">{archiveMessage}</p>
						{/if}

						<p class="text-[11px] text-surface-400 leading-relaxed">
							Un seul fichier ZIP avec la base et toutes les images (rapports et images de référence des cibles), pour
							changer d'ordinateur ou garder une copie de sécurité sur un autre disque. Les FITS n'y sont pas : le
							calage des images est dans la base.
						</p>
					</div>
				</section>
				{/if}

				{#if section === 'about'}
				<section class="space-y-4">
					<h3 class="section-title">À propos</h3>
					<div class="space-y-1 text-xs">
						<p class="text-white"><strong>All Night Long</strong> {appVersion ? `version ${appVersion}` : ''}</p>
						<p class="text-surface-300">Carnet d'observation et de planification pour l'astrophotographie.</p>
					</div>
					<div class="space-y-1">
						<span class="block text-xs text-white font-bold">Base de données</span>
						<p class="text-[11px] text-surface-300 break-all select-text font-mono">{appState.settings.databasePath || '—'}</p>
						<p class="text-[11px] text-surface-400">Toutes les fiches, observations et réglages. Les images restent à leur place sur le disque.</p>
					</div>
					<div class="space-y-1.5">
						<span class="block text-xs text-white font-bold">Données et outils embarqués</span>
						<ul class="text-[11px] text-surface-300 space-y-1 leading-relaxed">
							{#each CREDITS as credit (credit.name)}
								<li><strong class="text-white">{credit.name}</strong> · {credit.role} <span class="text-surface-500">({credit.license})</span></li>
							{/each}
						</ul>
						<span class="block text-xs text-white font-bold pt-2">Outil externe facultatif</span>
						<p class="text-[11px] text-surface-300">
							<strong class="text-white">ASTAP</strong> · calage astrométrique des images sans FITS (Han Kleijn), téléchargé à la demande,
							non embarqué <span class="text-surface-500">(MPL 2.0)</span>
						</p>
					</div>
				</section>
				{/if}
				</div>
			</div>

			<div class="border-t border-[#333] px-6 py-4 flex justify-end gap-2">
				<button onclick={close} class="btn-secondary text-xs">Annuler</button>
				<button onclick={save} disabled={saving} class="btn-primary text-xs disabled:opacity-40">Enregistrer</button>
			</div>
		</div>
	</div>
{/if}

<style>
	/* 2/3 de la hauteur de la fenêtre de l'app, au format 4:3, sans dépasser 90 % de sa largeur ;
	   jamais plus petite que l'ancienne taille (56 × 40 rem) tant qu'elle tient dans la fenêtre */
	.settings-window {
		height: max(40rem, 66.667vh);
		width: min(max(56rem, calc(66.667vh * 4 / 3)), 90vw);
	}
	/* Explications : lignes d'environ 80 caractères au plus, les champs gardent toute la largeur */
	#settings-panel p {
		max-width: 80ch;
	}
	.section-tab {
		text-align: left;
		padding: 0.55rem 0.9rem 0.55rem calc(0.9rem - 3px);
		border-left: 3px solid transparent;
		font-size: 0.8rem;
		color: #a1a1aa;
	}
	.section-tab:hover {
		color: white;
		background: #202024;
	}
	/* Section choisie : gras, ▸, barre épaisse et fond (pas seulement une couleur) */
	.section-active {
		color: white;
		font-weight: 700;
		background: #26262b;
		border-left-color: white;
	}
	.section-title {
		font-size: 0.95rem;
		font-weight: 700;
		color: white;
		padding-bottom: 0.5rem;
		border-bottom: 1px solid #333;
	}
	.subsection-title {
		font-size: 0.8rem;
		font-weight: 700;
		color: white;
	}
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

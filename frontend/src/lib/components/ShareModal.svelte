<script module lang="ts">
	// Les choix sont retenus d'une fois sur l'autre, même après avoir fermé l'app
	interface ShareOptions {
		text: 'plain' | 'markdown' | 'instagram';
		showLocation: boolean;
		withNotes: boolean;
		frame: 'portrait' | 'square' | 'original';
		fit: 'fit' | 'crop';
		caption: boolean;
		signatureOn: boolean;
		signature: string;
	}
	const OPTIONS_KEY = 'allnightlong.shareOptions';
	const DEFAULTS: ShareOptions = {
		text: 'plain', showLocation: false, withNotes: false,
		frame: 'portrait', fit: 'fit', caption: true, signatureOn: false, signature: ''
	};

	function rememberedOptions(): ShareOptions {
		try {
			const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}');
			return { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
		} catch {
			return { ...DEFAULTS };
		}
	}

	let options = $state<ShareOptions>(rememberedOptions());
</script>

<script lang="ts">
	import { save as saveDialog, message } from '@tauri-apps/plugin-dialog';
	import { appState, imageSrc, imageTitle, type ObservationImage } from '$lib/state.svelte';
	import { imageCaption, shareTexts } from '$lib/shareData';

	// Partage d'une observation : texte des détails d'acquisition à copier, et image prête à poster
	// (cadre, ligne discrète, signature) composée par le backend.

	let request = $derived(appState.shareRequest);
	let obs = $derived(request?.obs ?? null);
	let images = $derived<ObservationImage[]>((obs?.images ?? []).filter((i: ObservationImage) => !i.missing && i.kind !== 'carte'));
	let selectedPath = $state('');
	let previewUrl = $state<string | null>(null);
	let imageError = $state('');
	let busy = $state(false);
	let notice = $state('');
	let generation = 0;

	let texts = $derived(obs ? shareTexts(obs, { showLocation: options.showLocation, withNotes: options.withNotes }) : null);
	let text = $derived(texts ? texts[options.text] : '');
	let caption = $derived(obs && options.caption ? imageCaption(obs) : '');
	let signature = $derived(options.signatureOn ? options.signature.trim() : '');

	const TEXTS: { value: ShareOptions['text']; label: string; hint: string }[] = [
		{ value: 'plain', label: 'Texte simple', hint: 'Forums (Webastro, Astrosurf), message, mail.' },
		{ value: 'markdown', label: 'Markdown', hint: 'Reddit (r/astrophotography), Cloudy Nights.' },
		{ value: 'instagram', label: 'Légende Instagram', hint: 'Quelques lignes et des hashtags.' }
	];
	const FRAMES: { value: ShareOptions['frame']; label: string }[] = [
		{ value: 'portrait', label: '4:5 portrait (1080 × 1350)' },
		{ value: 'square', label: 'Carré (1080 × 1080)' },
		{ value: 'original', label: 'Taille d’origine' }
	];
	const FITS: { value: ShareOptions['fit']; label: string; hint: string }[] = [
		{ value: 'fit', label: 'Ajuster', hint: 'Image entière, marges noires.' },
		{ value: 'crop', label: 'Recadrer', hint: 'Remplit le cadre, bords coupés.' }
	];

	// À l'ouverture : l'image demandée, sinon la favorite, sinon la première
	$effect(() => {
		if (!request) return;
		const wanted = request.imagePath && images.some(i => i.path === request.imagePath) ? request.imagePath : null;
		selectedPath = wanted ?? (images.find(i => i.isFavorite) ?? images.find(i => (i.favoriteTargetIds ?? []).length) ?? images[0])?.path ?? '';
	});

	$effect(() => {
		const current = JSON.stringify(options);
		try { localStorage.setItem(OPTIONS_KEY, current); } catch { /* stockage indisponible */ }
	});

	function imageBody(format: 'jpeg' | 'png', savePath?: string) {
		return {
			path: selectedPath,
			frame: options.frame,
			fit: options.fit,
			caption,
			signature,
			format,
			...(savePath ? { savePath } : {})
		};
	}

	// Aperçu de l'image composée, à chaque changement de réglage
	$effect(() => {
		if (!request || !selectedPath) return;
		const body = imageBody('jpeg');
		const id = ++generation;
		busy = true;
		const timer = setTimeout(async () => {
			try {
				const blob = await appState.shareImage(body);
				if (id !== generation) return;
				if (previewUrl) URL.revokeObjectURL(previewUrl);
				previewUrl = URL.createObjectURL(blob);
				imageError = '';
			} catch (err) {
				if (id === generation) imageError = (err as Error).message;
			} finally {
				if (id === generation) busy = false;
			}
		}, 150);
		return () => clearTimeout(timer);
	});

	function close() {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = null;
		imageError = '';
		notice = '';
		appState.closeShare();
	}

	function flash(text: string) {
		notice = text;
		setTimeout(() => {
			if (notice === text) notice = '';
		}, 2500);
	}

	async function copyText() {
		try {
			await navigator.clipboard.writeText(text);
			flash('Texte copié');
		} catch (err) {
			await message(`Le presse-papiers a refusé le texte : ${(err as Error).message}`, { title: 'Copie impossible', kind: 'error' });
		}
	}

	async function copyImage() {
		try {
			// Le presse-papiers n'accepte que le PNG ; la promesse est passée directement pour garder le
			// geste de l'utilisateur pendant la composition
			const png = appState.shareImage(imageBody('png'));
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
			flash('Image copiée');
		} catch (err) {
			await message(
				`Le presse-papiers a refusé l'image (${(err as Error).message}). Enregistrez-la plutôt avec « Enregistrer l'image… ».`,
				{ title: 'Copie impossible', kind: 'error' }
			);
		}
	}

	async function saveImage() {
		const base = `${(obs?.start ?? '').slice(0, 10)} ${appState.observationTargetNames(obs) || 'Observation'}`;
		const name = base.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ');
		const path = await saveDialog({ defaultPath: `${name}.jpg`, filters: [{ name: 'Image JPEG', extensions: ['jpg', 'jpeg'] }] });
		if (!path) return;
		try {
			await appState.shareImage(imageBody('jpeg', path));
			flash('Image enregistrée');
		} catch (err) {
			await message((err as Error).message, { title: 'Image non enregistrée', kind: 'error' });
		}
	}

	const choice = (selected: boolean) =>
		`text-left rounded-lg px-3 py-1.5 border-2 ${selected ? 'border-indigo-400 bg-[#1e1e21] text-white' : 'border-[#333] text-surface-300 hover:border-surface-500'}`;
</script>

<svelte:window onkeydown={(e) => request && e.key === 'Escape' && close()} />

{#if request && obs}
	<div class="fixed inset-0 bg-black/85 backdrop-blur-md z-70 flex items-center justify-center p-8">
		<div class="bg-[#161618] border border-[#333] rounded-xl w-full h-full max-w-7xl flex flex-col overflow-hidden shadow-2xl">
			<div class="h-14 border-b border-[#333] bg-[#1a1a1d] px-6 flex items-center justify-between shrink-0 select-none">
				<h2 class="text-sm font-bold uppercase tracking-widest text-white truncate">
					Partager <span class="text-indigo-300">— {appState.observationTargetNames(obs) || 'Observation'}</span>
				</h2>
				<div class="flex items-center gap-2">
					{#if notice}<span class="text-xs text-surface-200 mr-2">✓ {notice}</span>{/if}
					<button
						onclick={close}
						title="Fermer"
						class="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-surface-800 text-surface-400 hover:text-white transition-colors text-lg ml-2"
					>✕</button>
				</div>
			</div>

			<div class="flex-1 flex min-h-0">
				<!-- Réglages -->
				<aside class="w-72 shrink-0 border-r border-[#333] p-5 space-y-6 overflow-y-auto text-sm">
					<section>
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Image</h3>
						{#if images.length === 0}
							<p class="text-xs text-surface-500">Aucune image à partager dans ce rapport.</p>
						{:else}
							<div class="grid grid-cols-3 gap-1.5">
								{#each images as image (image.path)}
									{@const selected = image.path === selectedPath}
									<button
										type="button"
										onclick={() => (selectedPath = image.path)}
										aria-pressed={selected}
										title={imageTitle(image)}
										class="relative aspect-square rounded overflow-hidden {selected ? 'ring-4 ring-indigo-400' : 'ring-1 ring-[#333] opacity-70 hover:opacity-100'}"
									>
										<img src={imageSrc(image.path)} alt={imageTitle(image)} class="w-full h-full object-cover" />
										{#if selected}<span class="absolute top-0.5 left-0.5 bg-black/80 text-white text-xs font-bold px-1 rounded">✓</span>{/if}
									</button>
								{/each}
							</div>
						{/if}
					</section>

					<section>
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Cadre</h3>
						<div class="flex flex-col gap-1.5">
							{#each FRAMES as item (item.value)}
								{@const selected = options.frame === item.value}
								<button type="button" onclick={() => (options.frame = item.value)} aria-pressed={selected} class={choice(selected)}>
									<span class:font-bold={selected}>{selected ? '✓ ' : ''}{item.label}</span>
								</button>
							{/each}
						</div>
						{#if options.frame !== 'original'}
							<div class="grid grid-cols-2 gap-1.5 mt-1.5">
								{#each FITS as item (item.value)}
									{@const selected = options.fit === item.value}
									<button type="button" onclick={() => (options.fit = item.value)} aria-pressed={selected} class={choice(selected)}>
										<span class:font-bold={selected}>{selected ? '✓ ' : ''}{item.label}</span>
										<span class="block text-[11px] text-surface-500">{item.hint}</span>
									</button>
								{/each}
							</div>
						{/if}
					</section>

					<section class="space-y-2">
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Ligne en bas de l'image</h3>
						<label class="flex items-start gap-2 cursor-pointer">
							<input type="checkbox" bind:checked={options.caption} class="mt-0.5" />
							<span>Cibles, date, intégration</span>
						</label>
						<label class="flex items-start gap-2 cursor-pointer">
							<input type="checkbox" bind:checked={options.signatureOn} class="mt-0.5" />
							<span>Signature</span>
						</label>
						{#if options.signatureOn}
							<input type="text" bind:value={options.signature} placeholder="Nom ou pseudo" class="form-input text-xs w-full" aria-label="Signature" />
						{/if}
					</section>

					<section>
						<h3 class="text-[10px] uppercase font-bold text-surface-400 mb-2">Texte</h3>
						<div class="flex flex-col gap-1.5">
							{#each TEXTS as item (item.value)}
								{@const selected = options.text === item.value}
								<button type="button" onclick={() => (options.text = item.value)} aria-pressed={selected} class={choice(selected)}>
									<span class:font-bold={selected}>{selected ? '✓ ' : ''}{item.label}</span>
									<span class="block text-[11px] text-surface-500">{item.hint}</span>
								</button>
							{/each}
						</div>
						<div class="space-y-2 mt-2">
							<label class="flex items-start gap-2 cursor-pointer">
								<input type="checkbox" bind:checked={options.showLocation} class="mt-0.5" />
								<span>Nom du lieu<span class="block text-[11px] text-surface-500">Sinon, seul le Bortle est indiqué.</span></span>
							</label>
							<label class="flex items-start gap-2 cursor-pointer">
								<input type="checkbox" bind:checked={options.withNotes} class="mt-0.5" />
								<span>Notes de l'observation</span>
							</label>
						</div>
					</section>
				</aside>

				<!-- Aperçus -->
				<div class="flex-1 min-w-0 flex">
					<div class="flex-1 min-w-0 flex flex-col border-r border-[#333]">
						<div class="flex items-center justify-between px-4 py-2 border-b border-[#333] shrink-0">
							<span class="text-[10px] uppercase font-bold text-surface-400">Image prête à poster</span>
							<div class="flex gap-2">
								<button onclick={copyImage} disabled={!selectedPath || !!imageError} class="btn-secondary text-xs">Copier l'image</button>
								<button onclick={saveImage} disabled={!selectedPath || !!imageError} class="btn-primary text-xs">Enregistrer l'image…</button>
							</div>
						</div>
						<div class="flex-1 min-h-0 relative bg-[#2a2a2e] flex items-center justify-center p-4">
							{#if imageError}
								<p class="text-sm text-red-300 max-w-md">⚠ {imageError}</p>
							{:else if previewUrl}
								<img src={previewUrl} alt="Aperçu à poster" class="max-w-full max-h-full object-contain shadow-lg" />
							{:else if !selectedPath}
								<p class="text-sm text-surface-400">Pas d'image.</p>
							{/if}
							{#if busy}
								<div class="absolute top-3 right-4 text-xs bg-black/70 text-surface-200 px-3 py-1 rounded">Composition…</div>
							{/if}
						</div>
					</div>

					<div class="w-[26rem] shrink-0 flex flex-col">
						<div class="flex items-center justify-between px-4 py-2 border-b border-[#333] shrink-0">
							<span class="text-[10px] uppercase font-bold text-surface-400">Détails d'acquisition</span>
							<button onclick={copyText} class="btn-primary text-xs">Copier le texte</button>
						</div>
						<textarea readonly value={text} aria-label="Texte à copier" class="flex-1 min-h-0 bg-[#121214] text-surface-100 text-xs font-mono p-4 resize-none border-0 focus:outline-none"></textarea>
					</div>
				</div>
			</div>
		</div>
	</div>
{/if}

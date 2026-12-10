<script lang="ts">
	import { appState, formatDate, imageSrc, imageTitle, type ObservationImage } from '$lib/state.svelte';
	import { fade, slide } from 'svelte/transition'; // [3]
	import { parseSexagesimal } from '$lib/astro';
	import { aladinWcsHeader, canOverlay } from '$lib/aladinOverlay';

	// Miroir ESA du relevé DSS2 couleur : l'appli ne dépend pas des serveurs du CDS pour l'imagerie
	const DSS_SURVEY_URL = 'https://skies.esac.esa.int/DSSColor/';
	// Calque Aladin de la photo superposée (une seule à la fois)
	const OVERLAY_LAYER = 'photo';

	interface Overlay {
		key: string;
		image: ObservationImage;
		label: string;
	}

	let mapError = $state('');
	let aladinReady = $state(false);
	let shownKey = $state<string | null>(null);
	let overlayStatus = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
	let overlayError = $state('');
	let opacity = $state(70);
	let A: any = null;
	let aladin: any = null;
	let layer: any = null;

	// Ouverte depuis un rapport : cette image seule. Sinon, les images calées des observations de la cible :
	// celles de la cible et celles du champ entier.
	let overlays = $derived.by((): Overlay[] => {
		const fromReport = appState.mapOverlayImage;
		if (fromReport) return [{ key: 'rapport', image: fromReport.image, label: fromReport.title }];
		const targetId = appState.activeTarget?.id;
		const list: (Overlay & { start: string })[] = [];
		for (const obs of appState.observations) {
			if (!obs.targets?.some((t: { targetId: number | null }) => t.targetId === targetId)) continue;
			(obs.images ?? []).forEach((image: ObservationImage, i: number) => {
				if (!image.wcs || image.missing) return;
				if (image.targetIds.length && !image.targetIds.includes(targetId as number)) return;
				list.push({ key: `${obs.id}-${image.id ?? i}`, image, label: formatDate(obs.start), start: String(obs.start ?? '') });
			});
		}
		// Les plus récentes d'abord
		return list.sort((a, b) => b.start.localeCompare(a.start));
	});
	let displayable = $derived(overlays.filter(o => canOverlay(o.image.path)));
	let undisplayable = $derived(overlays.length - displayable.length);

	// Des coordonnées évitent la résolution du nom par Sesame, service uniquement hébergé au CDS
	function getAladinTarget(target: { name: string; ra: string; dec: string }): string {
		const raHours = parseSexagesimal(target.ra);
		const dec = parseSexagesimal(target.dec);
		if (raHours === null || dec === null) return target.name;

		return `${(raHours * 15).toFixed(6)} ${dec >= 0 ? '+' : ''}${dec.toFixed(6)}`;
	}

	function initialTarget() {
		const wcs = appState.mapOverlayImage?.image.wcs;
		if (wcs) return `${wcs.crval[0].toFixed(6)} ${wcs.crval[1] >= 0 ? '+' : ''}${wcs.crval[1].toFixed(6)}`;
		return appState.activeTarget ? getAladinTarget(appState.activeTarget) : 'M42';
	}

	// La vue (centre, zoom) reste celle de l'utilisateur ; fit : cadrer sur l'image une fois chargée,
	// seulement à l'ouverture depuis un rapport (« Centrer » le fait sinon à la demande)
	function showOverlay(overlay: Overlay, fit = false) {
		if (!aladin || !overlay.image.wcs) return;
		shownKey = overlay.key;
		overlayStatus = 'loading';
		overlayError = '';
		const ext = overlay.image.path.split('.').pop()?.toLowerCase();
		layer = A.image(imageSrc(overlay.image.path), {
			name: imageTitle(overlay.image),
			imgFormat: ext === 'png' ? 'png' : 'jpeg',
			wcs: aladinWcsHeader(overlay.image.wcs),
			successCallback: (ra: number, dec: number, fov: number) => {
				if (shownKey !== overlay.key) return;
				overlayStatus = 'ready';
				if (!fit) return;
				aladin.gotoRaDec(ra, dec);
				aladin.setFoV(fov * 1.15);
			},
			errorCallback: (err: unknown) => {
				if (shownKey !== overlay.key) return;
				console.error('Superposition impossible :', err);
				overlayStatus = 'error';
				overlayError = "Impossible d'afficher cette image sur la carte.";
			}
		});
		aladin.setOverlayImageLayer(layer, OVERLAY_LAYER);
		layer.setOpacity(opacity / 100);
	}

	function hideOverlay() {
		shownKey = null;
		overlayStatus = 'idle';
		overlayError = '';
		layer = null;
		aladin?.removeImageLayer(OVERLAY_LAYER);
	}

	function centerOnOverlay() {
		layer?.focusOn();
	}

	function setOpacity(value: number) {
		opacity = value;
		layer?.setOpacity(value / 100);
	}

	function initAladin(node: HTMLElement) {
		let destroyed = false;
		mapError = '';

		// Import à la demande : ces 2,4 Mo ne doivent pas ralentir le démarrage de l'appli
		import('aladin-lite')
			.then(async ({ default: lib }) => {
				await lib.init;
				if (destroyed) return;

				A = lib;
				aladin = A.aladin(node, {
					survey: DSS_SURVEY_URL,
					target: initialTarget(),
					fov: 1.5,
					showFullscreenControl: false,
					showLayersControl: true
				});
				aladinReady = true;
				if (appState.mapOverlayImage && displayable.length) showOverlay(displayable[0], true);
			})
			.catch((err) => {
				console.error("Erreur d'initialisation d'Aladin:", err);
				mapError = "Impossible d'initialiser la carte céleste.";
			});

		return {
			destroy() {
				destroyed = true;
				aladin = null;
				layer = null;
				aladinReady = false;
				shownKey = null;
				overlayStatus = 'idle';
			}
		};
	}
</script>

{#if appState.showMapModal && (appState.mapOverlayImage || appState.activeTarget)}
	<div
		transition:fade={{ duration: 150 }}
		class="fixed inset-0 bg-black/85 backdrop-blur-md z-70 flex items-center justify-center p-8"
	>
		<div
			transition:slide={{ duration: 200 }}
			class="bg-[#161619] border border-[#333] rounded-2xl w-[90vw] h-[85vh] flex flex-col overflow-hidden shadow-2xl"
		>
			<div class="h-14 border-b border-[#333] bg-[#1a1a1d] px-6 flex items-center justify-between shrink-0 select-none">
				<div class="flex items-center space-x-3">
					<span class="text-xl">🌌</span>
					<h2 class="text-sm font-bold uppercase tracking-widest text-white">
						{#if appState.mapOverlayImage}
							Carte Céleste — {appState.mapOverlayImage.title}
						{:else if appState.activeTarget}
							Carte Céleste — {appState.activeTarget.name} ({appState.activeTarget.usualName || 'Inconnu'})
						{/if}
					</h2>
				</div>
				<button
					onclick={() => appState.closeMap()}
					class="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-surface-800 text-surface-400 hover:text-white transition-colors text-lg"
				>
					✕
				</button>
			</div>

			{#if mapError}
				<div class="flex-1 w-full bg-black flex items-center justify-center text-sm text-surface-400">
					{mapError}
				</div>
			{:else}
				<div class="flex-1 flex min-h-0">
					<div use:initAladin class="flex-1 min-w-0 bg-black"></div>

					<aside class="w-72 shrink-0 border-l border-[#333] bg-[#1a1a1d] p-4 flex flex-col gap-3 overflow-y-auto">
						<span class="text-[10px] uppercase font-bold text-surface-400">{appState.mapOverlayImage ? 'Image superposée' : 'Mes images sur la carte'}</span>

						{#if displayable.length === 0}
							<p class="text-xs text-surface-400 leading-relaxed">
								Aucune image calée pour cette cible. Dans une observation, ouvrez une image et utilisez
								« Caler depuis un FITS… » : elle pourra alors être superposée ici.
							</p>
						{:else}
							<div class="flex flex-col gap-1">
								{#each displayable as overlay (overlay.key)}
									{@const shown = overlay.key === shownKey}
									<button
										type="button"
										disabled={!aladinReady}
										aria-pressed={shown}
										onclick={() => (shown ? hideOverlay() : showOverlay(overlay))}
										class="flex items-center gap-2 p-1.5 rounded text-left transition-colors disabled:opacity-50 {shown
											? 'border-2 border-indigo-400 bg-indigo-500/15'
											: 'border border-[#333] hover:border-surface-500'}"
									>
										<img src={imageSrc(overlay.image.path)} alt="" class="w-12 h-9 shrink-0 rounded object-cover bg-black/40" />
										<span class="min-w-0 flex-1">
											<span class="block text-xs text-white truncate {shown ? 'font-bold' : ''}">{imageTitle(overlay.image)}</span>
											<span class="block text-[10px] text-surface-400 truncate">{overlay.label}</span>
										</span>
										<span class="shrink-0 text-[10px] {shown ? 'font-bold text-white' : 'text-surface-500'}">
											{#if shown}{overlayStatus === 'loading' ? '…' : '✓ affichée'}{:else}afficher{/if}
										</span>
									</button>
								{/each}
							</div>

							{#if shownKey}
								<div class="flex flex-col gap-2 border-t border-[#333] pt-3">
									{#if overlayStatus === 'error'}
										<p class="text-xs text-red-300">⚠ {overlayError}</p>
									{/if}
									<label for="overlay-opacity" class="flex justify-between text-[10px] text-surface-400">
										<span>Opacité</span><span class="text-white">{opacity} %</span>
									</label>
									<input
										id="overlay-opacity"
										type="range"
										min="0"
										max="100"
										step="5"
										value={opacity}
										oninput={(e) => setOpacity(Number(e.currentTarget.value))}
									/>
									<div class="flex gap-2">
										<button type="button" class="btn-secondary text-xs flex-1" onclick={centerOnOverlay} disabled={overlayStatus !== 'ready'}>Centrer</button>
										<button type="button" class="btn-secondary text-xs flex-1" onclick={hideOverlay}>Masquer</button>
									</div>
								</div>
							{/if}
						{/if}

						{#if undisplayable}
							<p class="text-[10px] text-surface-500 leading-relaxed">
								{undisplayable} image{undisplayable > 1 ? 's' : ''} calée{undisplayable > 1 ? 's' : ''} dans un format que la carte n'affiche pas (TIFF…) : exportez-la en JPEG ou PNG.
							</p>
						{/if}
					</aside>
				</div>
			{/if}
		</div>
	</div>
{/if}

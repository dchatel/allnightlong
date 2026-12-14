<script lang="ts" module>
	import type { FieldContents as Field } from '$lib/state.svelte';
	const fieldCache = new Map<string, Field>();
</script>

<script lang="ts">
	import {
		appState, formatDec, formatRa, formatWcsSummary, imageSrc, imageTitle, IMAGE_KINDS,
		type FieldContents, type ObservationImage
	} from '$lib/state.svelte';
	import { fade } from 'svelte/transition';
	import { untrack } from 'svelte';
	import SkyOverlay from './SkyOverlay.svelte';
	import { pixelToSky } from '$lib/wcs';

	// Visionneuse plein écran des images d'une observation : zoom à la molette vers le curseur,
	// déplacement en glissant, double-clic entre l'image entière et le 100 % (un pixel de l'image par
	// pixel de l'écran), touches + − 0 1, ← → pour passer d'une image à l'autre. Barre d'infos en bas.
	let {
		images,
		index = $bindable(0),
		subtitle,
		context = '',
		oncompare,
		onclose
	}: {
		images: ObservationImage[];
		index?: number;
		subtitle: (image: ObservationImage) => string;
		// Date de l'observation, par exemple
		context?: string;
		oncompare?: () => void;
		onclose: () => void;
	} = $props();

	let image = $derived(images[index] ?? null);

	// --- Géométrie : l'image (taille naturelle nw × nh) est placée à (x, y) dans la scène, à l'échelle s ---
	let stageW = $state(0);
	let stageH = $state(0);
	let nw = $state(0);
	let nh = $state(0);
	let s = $state(1);
	let x = $state(0);
	let y = $state(0);
	let fitted = $state(true);
	const MAX_SCALE = 16;

	let fitScale = $derived(nw && nh && stageW && stageH ? Math.min(stageW / nw, stageH / nh) : 1);
	// Pas plus petit que l'image entière ; une petite image (agrandie pour tenir l'écran) peut revenir à 100 %
	let minScale = $derived(Math.min(fitScale, 1));

	// Garde l'image dans la scène : centrée si elle est plus petite, sinon sans bande vide sur les bords
	function clamp(scale: number, px: number, py: number) {
		const w = nw * scale, h = nh * scale;
		const cx = w <= stageW ? (stageW - w) / 2 : Math.min(0, Math.max(stageW - w, px));
		const cy = h <= stageH ? (stageH - h) / 2 : Math.min(0, Math.max(stageH - h, py));
		return { cx, cy };
	}

	function setView(scale: number, px: number, py: number) {
		s = Math.min(MAX_SCALE, Math.max(minScale, scale));
		const { cx, cy } = clamp(s, px, py);
		x = cx;
		y = cy;
	}

	function fit() {
		fitted = true;
		setView(fitScale, 0, 0);
	}

	// Change d'échelle autour d'un point de la scène (le point sous la souris reste immobile)
	function zoomAt(scale: number, sx = stageW / 2, sy = stageH / 2) {
		const next = Math.min(MAX_SCALE, Math.max(minScale, scale));
		// Revenu à l'image entière : elle se réajuste de nouveau à la fenêtre
		if (Math.abs(next - fitScale) < 0.001) return fit();
		fitted = false;
		setView(next, sx - ((sx - x) * next) / s, sy - ((sy - y) * next) / s);
	}

	// Image entière tant qu'on n'a pas zoomé, y compris quand la fenêtre change de taille
	$effect(() => {
		if (fitted && nw && stageW) fit();
	});

	function onLoad(e: Event) {
		const img = e.currentTarget as HTMLImageElement;
		nw = img.naturalWidth;
		nh = img.naturalHeight;
		fit();
	}

	// Nouvelle image : on repart de l'image entière
	$effect(() => {
		void image?.path;
		nw = 0;
		nh = 0;
		fitted = true;
	});

	function onWheel(e: WheelEvent) {
		e.preventDefault();
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		zoomAt(s * (e.deltaY < 0 ? 1.25 : 1 / 1.25), e.clientX - rect.left, e.clientY - rect.top);
	}

	let dragging: { x: number; y: number; ox: number; oy: number; moved: boolean } | null = null;
	let grabbing = $state(false);
	function onDown(e: PointerEvent) {
		if (e.button !== 0) return;
		dragging = { x: e.clientX, y: e.clientY, ox: x, oy: y, moved: false };
		grabbing = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	// Pixel de l'image sous le curseur (première ligne en haut, comme le calage), et sa position sur le ciel
	let cursor = $state<{ px: number; py: number; sky: string } | null>(null);
	let pointer = $state<{ sx: number; sy: number } | null>(null);
	function onMove(e: PointerEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
		pointer = { sx, sy };
		const px = (sx - x) / s, py = (sy - y) / s;
		let sky = '';
		const wcs = image?.wcs;
		if (wcs && nw) {
			const k = nw / wcs.width;
			const pos = pixelToSky(wcs, px / k + 0.5, py / k + 0.5);
			sky = `AD ${formatRa(pos.ra)} · Dec ${formatDec(pos.dec)}`;
		}
		cursor = px >= 0 && py >= 0 && px < nw && py < nh ? { px: Math.floor(px) + 1, py: Math.floor(py) + 1, sky } : null;
		if (!dragging) return;
		const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
		if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
		const { cx, cy } = clamp(s, dragging.ox + dx, dragging.oy + dy);
		x = cx;
		y = cy;
	}
	function onUp() {
		dragging = null;
		grabbing = false;
	}

	// Double-clic : image entière ↔ 100 % au point cliqué
	function onDouble(e: MouseEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		if (fitted || Math.abs(s - fitScale) < 0.001) zoomAt(1, e.clientX - rect.left, e.clientY - rect.top);
		else fit();
	}

	function step(delta: number) {
		if (images.length < 2) return;
		index = (index + delta + images.length) % images.length;
	}

	// Phase de capture : Échap ferme la visionneuse sans fermer le rapport
	function handleKeydown(e: KeyboardEvent) {
		if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
		const keys: Record<string, () => void> = {
			Escape: onclose,
			ArrowRight: () => step(1),
			ArrowLeft: () => step(-1),
			'+': () => zoomAt(s * 1.5),
			'=': () => zoomAt(s * 1.5),
			'-': () => zoomAt(s / 1.5),
			'0': fit,
			'1': () => zoomAt(1),
			a: () => calibrated && (annotations = !annotations),
			g: () => calibrated && toggleGrid(),
			r: () => calibrated && toggleMarkers()
		};
		const action = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		if (!action) return;
		e.preventDefault();
		e.stopPropagation();
		action();
	}

	let percent = $derived(Math.round(s * 100));
	let isFit = $derived(Math.abs(s - fitScale) < 0.001);
	// Zoom au-delà de 200 % : les pixels restent nets (on voit les vraies étoiles, pas un flou
	// d'interpolation) ; pas pour une petite image simplement affichée entière
	let pixelated = $derived(s >= 2 && !isFit);

	// Mini-carte : la partie visible quand l'image dépasse de la scène
	const MINI = 150;
	let mini = $derived.by(() => {
		if (!nw || !nh || (nw * s <= stageW + 1 && nh * s <= stageH + 1)) return null;
		const k = MINI / Math.max(nw, nh);
		const left = Math.max(0, -x / s), top = Math.max(0, -y / s);
		const right = Math.min(nw, (stageW - x) / s), bottom = Math.min(nh, (stageH - y) / s);
		return { w: nw * k, h: nh * k, rx: left * k, ry: top * k, rw: (right - left) * k, rh: (bottom - top) * k };
	});

	// Appui sur la mini-carte : la vue se centre sur ce point, puis suit la souris tant que le bouton reste appuyé
	let miniDragging = $state(false);
	function centerOnMini(e: PointerEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * nw;
		const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)) * nh;
		fitted = false;
		const { cx, cy } = clamp(s, stageW / 2 - px * s, stageH / 2 - py * s);
		x = cx;
		y = cy;
	}
	function onMiniDown(e: PointerEvent) {
		if (e.button !== 0) return;
		// La scène ne démarre pas son propre glisser
		e.stopPropagation();
		miniDragging = true;
		centerOnMini(e);
		try {
			(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		} catch {
			// Pointeur déjà relâché : le centrage suffit
		}
	}
	function onMiniMove(e: PointerEvent) {
		e.stopPropagation();
		if (miniDragging) centerOnMini(e);
	}
	function onMiniUp(e: PointerEvent) {
		e.stopPropagation();
		miniDragging = false;
	}

	let summary = $derived(image?.wcsSummary ? formatWcsSummary(image.wcsSummary) : null);

	// --- Image calée : annotations, grille, repères ---
	let calibrated = $derived(!!image?.wcs && !image.missing);
	// Annotations : selon les paramètres à l'ouverture, puis bouton ou touche A pour cette visionneuse
	let annotations = $state(untrack(() => appState.settings.viewerAnnotations));
	// Grille et repères : le dernier choix est gardé
	const stored = (key: string, fallback: boolean) => {
		try {
			const raw = localStorage.getItem(`allnightlong.${key}`);
			return raw === null ? fallback : raw === 'true';
		} catch {
			return fallback;
		}
	};
	let grid = $state(stored('viewerGrid', false));
	let markers = $state(stored('viewerMarkers', true));
	function remember(key: string, value: boolean) {
		try { localStorage.setItem(`allnightlong.${key}`, String(value)); } catch { /* stockage indisponible */ }
	}
	function toggleGrid() {
		grid = !grid;
		remember('viewerGrid', grid);
	}
	function toggleMarkers() {
		markers = !markers;
		remember('viewerMarkers', markers);
	}

	// Objets du champ (catalogue et cibles), gardés pour la session : la visionneuse rouvre sans attendre
	let field = $state<FieldContents | null>(null);
	$effect(() => {
		const wcs = image?.wcs ? $state.snapshot(image.wcs) : null;
		appState.targets.length;
		field = null;
		if (!wcs) return;
		const key = JSON.stringify([wcs.width, wcs.height, wcs.crval, wcs.crpix, wcs.cd, appState.targets.length]);
		const cached = fieldCache.get(key);
		if (cached) {
			field = cached;
			return;
		}
		let cancelled = false;
		appState.fieldObjects(wcs).then((result) => {
			if (!result) return;
			fieldCache.set(key, result);
			if (!cancelled) field = result;
		});
		return () => {
			cancelled = true;
		};
	});
	let hovered = $state('');
	const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
</script>

<svelte:window onkeydowncapture={handleKeydown} />

{#if image}
	<div transition:fade={{ duration: 120 }} class="fixed inset-0 z-70 bg-black/95 flex flex-col p-5 gap-3" role="dialog" aria-modal="true" aria-label="Visionneuse d'images">
		<!-- En-tête : titre, position, zoom, fermer -->
		<div class="flex items-center justify-between gap-4 text-white shrink-0">
			<div class="min-w-0">
				<span class="block text-sm font-bold">{imageTitle(image)}</span>
				<span class="block text-xs text-surface-400 truncate">{subtitle(image)}</span>
			</div>
			<div class="flex items-center gap-2 text-xs shrink-0">
				{#if images.length > 1}
					<span class="text-surface-400 mr-2 tabular-nums">{index + 1} / {images.length}</span>
				{/if}
				<button type="button" onclick={() => zoomAt(s / 1.5)} class="btn-secondary px-2" title="Dézoomer (−)">−</button>
				<span class="w-24 text-center tabular-nums" title="100 % : un pixel de l'image par pixel de l'écran">
					{isFit ? `Entière · ${percent} %` : `${percent} %`}
				</span>
				<button type="button" onclick={() => zoomAt(s * 1.5)} class="btn-secondary px-2" title="Zoomer (+)">+</button>
				<button type="button" onclick={fit} class="btn-secondary" class:font-bold={isFit} title="Image entière (0)">{isFit ? '✓ ' : ''}Entière</button>
				<button type="button" onclick={() => zoomAt(1)} class="btn-secondary" class:font-bold={percent === 100} title="Taille réelle (1)">{percent === 100 ? '✓ ' : ''}100 %</button>
				{#if calibrated}
					<span class="w-px h-5 bg-[#3f3f46] mx-1"></span>
					<button type="button" onclick={() => (annotations = !annotations)} class="btn-secondary" class:font-bold={annotations}
						aria-pressed={annotations} title="Objets du catalogue et cibles (A)">{annotations ? '✓ ' : ''}Annotations</button>
					<button type="button" onclick={toggleGrid} class="btn-secondary" class:font-bold={grid}
						aria-pressed={grid} title="Grille de coordonnées (G)">{grid ? '✓ ' : ''}Grille</button>
					<button type="button" onclick={toggleMarkers} class="btn-secondary" class:font-bold={markers}
						aria-pressed={markers} title="Nord, est et barre d'échelle (R)">{markers ? '✓ ' : ''}Repères</button>
				{/if}
				{#if oncompare && images.length > 1}
					<button type="button" onclick={oncompare} class="btn-secondary ml-2">⇆ Comparer…</button>
				{/if}
				<button type="button" onclick={onclose} class="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-surface-800 text-surface-400 hover:text-white text-lg ml-2" title="Fermer (Échap)">✕</button>
			</div>
		</div>

		<!-- Scène -->
		<div class="flex-1 min-h-0 flex items-stretch gap-3">
			{#if images.length > 1}
				<button type="button" onclick={() => step(-1)} class="nav-arrow" title="Image précédente (←)" aria-label="Image précédente">‹</button>
			{/if}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="stage flex-1 min-w-0 relative overflow-hidden select-none"
				class:grab={!isFit || nw * s > stageW || nh * s > stageH}
				class:grabbing
				bind:clientWidth={stageW}
				bind:clientHeight={stageH}
				onwheel={onWheel}
				onpointerdown={onDown}
				onpointermove={onMove}
				onpointerup={onUp}
				onpointercancel={onUp}
				onpointerleave={() => { cursor = null; pointer = null; }}
				ondblclick={onDouble}
			>
				{#if image.missing}
					<div class="absolute inset-0 flex flex-col items-center justify-center text-center p-4">
						<span class="text-sm font-bold text-surface-400">Image introuvable</span>
						<span class="text-[11px] text-surface-500 break-all mt-1">{image.path}</span>
					</div>
				{:else}
					{#key image.path}
						<img
							src={imageSrc(image.path)}
							alt={imageTitle(image)}
							draggable="false"
							onload={onLoad}
							class="absolute left-0 top-0 max-w-none"
							class:pixelated
							style="transform: translate({x}px, {y}px) scale({s}); transform-origin: 0 0; visibility: {nw ? 'visible' : 'hidden'}"
						/>
					{/key}
					{#if calibrated && image.wcs && nw}
						<SkyOverlay wcs={image.wcs} {field} {nw} {s} {x} {y} {stageW} {stageH} {annotations} {grid} {markers}
							density={appState.settings.viewerDensity} {pointer} bind:hovered />
					{/if}
					{#if mini}
						<!-- Mini-carte : cadre de la partie visible -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div class="mini" class:mini-active={miniDragging} style="width: {mini.w}px; height: {mini.h}px"
							title="Appuyer et glisser pour se déplacer dans l'image"
							onpointerdown={onMiniDown} onpointermove={onMiniMove} onpointerup={onMiniUp} onpointercancel={onMiniUp}
							ondblclick={e => e.stopPropagation()} onwheel={e => e.stopPropagation()}>
							<img src={imageSrc(image.path)} alt="" draggable="false" class="w-full h-full" />
							<div class="mini-frame" style="left: {mini.rx}px; top: {mini.ry}px; width: {mini.rw}px; height: {mini.rh}px"></div>
						</div>
					{/if}
				{/if}
			</div>
			{#if images.length > 1}
				<button type="button" onclick={() => step(1)} class="nav-arrow" title="Image suivante (→)" aria-label="Image suivante">›</button>
			{/if}
		</div>

		<!-- Barre d'infos -->
		<div class="shrink-0 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-surface-300 border-t border-[#2a2a2d] pt-2">
			<span title={image.path}><span class="text-surface-500">Fichier</span> {fileName(image.path)}</span>
			{#if nw}<span><span class="text-surface-500">Taille</span> {nw} × {nh} px</span>{/if}
			<span><span class="text-surface-500">Type</span> {IMAGE_KINDS[image.kind] ?? image.kind}</span>
			{#if image.software}<span><span class="text-surface-500">Logiciel</span> {image.software}</span>{/if}
			{#if image.palette}<span><span class="text-surface-500">Palette</span> {image.palette}</span>{/if}
			{#if context}<span>{context}</span>{/if}
			{#if summary}
				<span><span class="text-surface-500">Calée</span> centre {summary.center} · champ {summary.field} · {summary.scale} · {summary.orientation}</span>
			{:else}
				<span class="text-surface-500">Non calée</span>
			{/if}
			<span class="ml-auto tabular-nums text-surface-300 text-right">
				{#if hovered}<span class="text-white font-bold">{hovered}</span>{#if cursor} · {/if}{/if}
				{#if cursor}{cursor.sky ? `${cursor.sky} · ` : ''}pixel {cursor.px}, {cursor.py}{/if}
			</span>
		</div>
		{#if image.caption}
			<p class="shrink-0 -mt-1 text-xs text-surface-200">{image.caption}</p>
		{/if}
		<p class="shrink-0 -mt-2 text-[10px] text-surface-500">
			Molette : zoom · glisser (ou sur la mini-carte) : déplacer · double-clic : entière ↔ 100 % · + − 0 1 · ← → images{#if calibrated} · A annotations · G grille · R repères{/if} · Échap : fermer
		</p>
	</div>
{/if}

<style>
	.stage {
		background: #000;
		border: 1px solid #27272a;
		border-radius: 6px;
		touch-action: none;
	}
	.grab {
		cursor: grab;
	}
	.grabbing {
		cursor: grabbing;
	}
	.pixelated {
		image-rendering: pixelated;
	}
	.nav-arrow {
		font-size: 2.25rem;
		color: rgb(255 255 255 / 0.6);
		padding: 0 0.4rem;
	}
	.nav-arrow:hover {
		color: white;
	}
	.mini {
		position: absolute;
		right: 10px;
		bottom: 10px;
		border: 1px solid #71717a;
		background: #000;
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.6);
		cursor: pointer;
		touch-action: none;
	}
	.mini:hover,
	.mini-active {
		border-color: white;
	}
	.mini-active {
		cursor: grabbing;
	}
	.mini img {
		pointer-events: none;
		opacity: 0.75;
		object-fit: fill;
	}
	/* Partie visible : cadre blanc épais et ombre, lisible sur une image claire comme sombre */
	.mini-frame {
		position: absolute;
		border: 2px solid white;
		box-shadow: 0 0 0 1px black;
	}
</style>

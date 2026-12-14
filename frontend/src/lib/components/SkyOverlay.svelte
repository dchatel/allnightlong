<script lang="ts">
	import { appState, type CatalogObject, type FieldContents, type ImageWcs, type ViewerDensity } from '$lib/state.svelte';
	import { objectSummary } from '$lib/catalog';
	import { arcsecPerPixel, gridLabel, gridLines, scaleBar, skyAxes } from '$lib/wcs';

	// Surimpression d'une image calée dans la visionneuse : repères (nord, est, échelle), grille de
	// coordonnées, objets du catalogue et cibles. Dessinée en coordonnées de l'écran, au-dessus de l'image.
	let {
		wcs,
		field,
		nw,
		s,
		x,
		y,
		stageW,
		stageH,
		annotations,
		grid,
		markers,
		density,
		pointer,
		hovered = $bindable('')
	}: {
		wcs: ImageWcs;
		field: FieldContents | null;
		nw: number; // largeur naturelle de l'image affichée
		s: number;
		x: number;
		y: number;
		stageW: number;
		stageH: number;
		annotations: boolean;
		grid: boolean;
		markers: boolean;
		density: ViewerDensity;
		pointer: { sx: number; sy: number } | null;
		hovered?: string;
	} = $props();

	// Pixels de l'image affichée par pixel du calage (1, sauf image redimensionnée depuis le calage)
	let k = $derived(nw && wcs.width ? nw / wcs.width : 1);
	const toScreen = (fx: number, fy: number) => ({ sx: x + (fx - 0.5) * k * s, sy: y + (fy - 0.5) * k * s });
	const toFits = (sx: number, sy: number) => ({ fx: (sx - x) / (k * s) + 0.5, fy: (sy - y) / (k * s) + 0.5 });

	// Partie de l'image visible, en pixels du calage
	let view = $derived.by(() => {
		const a = toFits(Math.max(0, x), Math.max(0, y));
		const b = toFits(Math.min(stageW, x + wcs.width * k * s), Math.min(stageH, y + wcs.height * k * s));
		return { x0: a.fx, y0: a.fy, x1: b.fx, y1: b.fy };
	});
	let visible = $derived.by(() => {
		const a = toScreen(view.x0, view.y0), b = toScreen(view.x1, view.y1);
		return { left: a.sx, top: a.sy, right: b.sx, bottom: b.sy };
	});

	// --- Repères : nord et est au centre de la vue, barre d'échelle ---
	let axes = $derived.by(() => {
		const { north, east } = skyAxes(wcs, (view.x0 + view.x1) / 2, (view.y0 + view.y1) / 2);
		const unit = (v: { x: number; y: number }) => {
			const n = Math.hypot(v.x, v.y) || 1;
			return { x: v.x / n, y: v.y / n };
		};
		return { north: unit(north), east: unit(east) };
	});
	let bar = $derived(scaleBar(arcsecPerPixel(wcs) / (k * s)));

	// --- Grille ---
	let gridPaths = $derived.by(() => {
		if (!grid) return [];
		return gridLines(wcs, view.x0, view.y0, view.x1, view.y1, 5).map(line => {
			const pieces = line.points.map(piece => piece.map(p => toScreen(p.x, p.y)));
			const d = pieces.map(piece => piece.map((p, i) => `${i ? 'L' : 'M'}${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join('')).join('');
			// Étiquette : là où la ligne entre dans la vue, par le bas (AD) ou par la gauche (Dec)
			let label: { sx: number; sy: number } | null = null;
			for (const piece of pieces) {
				for (let i = 1; i < piece.length && !label; i++) {
					const p = piece[i - 1], q = piece[i];
					if (line.kind === 'ra') {
						const edge = visible.bottom - 4;
						if ((p.sy - edge) * (q.sy - edge) <= 0 && p.sy !== q.sy) {
							const t = (edge - p.sy) / (q.sy - p.sy);
							const sx = p.sx + t * (q.sx - p.sx);
							if (sx > visible.left + 30 && sx < visible.right - 30) label = { sx, sy: edge };
						}
					} else {
						const edge = visible.left + 4;
						if ((p.sx - edge) * (q.sx - edge) <= 0 && p.sx !== q.sx) {
							const t = (edge - p.sx) / (q.sx - p.sx);
							const sy = p.sy + t * (q.sy - p.sy);
							if (sy > visible.top + 14 && sy < visible.bottom - 24) label = { sx: edge, sy };
						}
					}
				}
			}
			return { kind: line.kind, d, label, text: gridLabel(line.kind, line.value) };
		});
	});

	// --- Annotations ---
	interface Mark {
		key: string;
		name: string;
		detail: string;
		target: boolean;
		cx: number;
		cy: number;
		path: string; // contour (ellipse), vide pour un point
		r: number; // rayon approché à l'écran
		reticle?: number; // cible : demi-taille du réticule (0 : centre hors de la vue)
		label: { x: number; y: number; anchor: 'start' | 'end' | 'middle' } | null;
		dim: boolean;
	}

	// Ellipse d'un objet : grand axe, petit axe (minutes d'arc) et angle de position (depuis le nord vers l'est)
	function ellipse(obj: { x: number; y: number; majAx: number | null; minAx: number | null; posAng: number | null }) {
		const c = toScreen(obj.x, obj.y);
		if (!obj.majAx) return { ...c, path: '', r: 0 };
		const { north, east } = skyAxes(wcs, obj.x, obj.y);
		const pa = ((obj.posAng ?? 0) * Math.PI) / 180;
		// Pixels du calage pour 1′ le long du grand et du petit axe
		const major = { x: Math.cos(pa) * north.x + Math.sin(pa) * east.x, y: Math.cos(pa) * north.y + Math.sin(pa) * east.y };
		const minor = { x: -Math.sin(pa) * north.x + Math.cos(pa) * east.x, y: -Math.sin(pa) * north.y + Math.cos(pa) * east.y };
		const a = obj.majAx / 2, b = (obj.minAx ?? obj.majAx) / 2;
		const f = k * s;
		const points: string[] = [];
		for (let i = 0; i < 48; i++) {
			const t = (i / 48) * 2 * Math.PI;
			const px = c.sx + f * (a * Math.cos(t) * major.x + b * Math.sin(t) * minor.x);
			const py = c.sy + f * (a * Math.cos(t) * major.y + b * Math.sin(t) * minor.y);
			points.push(`${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`);
		}
		const r = f * a * Math.hypot(major.x, major.y);
		return { ...c, path: r >= 5 ? points.join('') + 'Z' : '', r };
	}

	// Une étiquette pour environ cette surface de la vue (pixels de l'écran)
	const CELL: Record<ViewerDensity, number> = { low: 320 * 200, normal: 200 * 120, high: 130 * 80 };
	const LABEL_H = 14;
	const labelWidth = (text: string, bold: boolean) => text.length * (bold ? 7 : 6.3) + 4;

	let marks = $derived.by((): Mark[] => {
		if (!annotations || !field) return [];
		const area = Math.max(0, visible.right - visible.left) * Math.max(0, visible.bottom - visible.top);
		const budget = Math.max(3, Math.floor(area / CELL[density]));
		const inView = (cx: number, cy: number, r: number) =>
			cx + r >= visible.left && cx - r <= visible.right && cy + r >= visible.top && cy - r <= visible.bottom;

		const taken: { l: number; t: number; r: number; b: number }[] = [];
		const place = (cx: number, cy: number, r: number, text: string, bold: boolean) => {
			const w = labelWidth(text, bold), gap = Math.max(4, r * 0.72) + 3;
			type Option = { x: number; y: number; anchor: 'start' | 'end' | 'middle' };
			const options: Option[] = [
				{ x: cx + gap, y: cy - gap + LABEL_H / 2, anchor: 'start' },
				{ x: cx - gap, y: cy - gap + LABEL_H / 2, anchor: 'end' },
				{ x: cx + gap, y: cy + gap + LABEL_H / 2, anchor: 'start' },
				{ x: cx - gap, y: cy + gap + LABEL_H / 2, anchor: 'end' }
			];
			// Objet plus grand que la vue : l'étiquette près de son centre, ramenée dans la vue
			if (r > 40) {
				const mx = Math.min(visible.right - w / 2 - 4, Math.max(visible.left + w / 2 + 4, cx));
				const my = Math.min(visible.bottom - 8, Math.max(visible.top + LABEL_H + 4, cy - 22));
				options.push({ x: mx, y: my, anchor: 'middle' });
			}
			for (const o of options) {
				const left = o.anchor === 'start' ? o.x : o.anchor === 'end' ? o.x - w : o.x - w / 2;
				const box = { l: left, t: o.y - LABEL_H + 3, r: left + w, b: o.y + 3 };
				if (box.l < visible.left || box.r > visible.right || box.t < visible.top || box.b > visible.bottom) continue;
				if (taken.some(t => box.l < t.r && box.r > t.l && box.t < t.b && box.b > t.t)) continue;
				taken.push(box);
				return o;
			}
			return null;
		};

		const result: Mark[] = [];
		// Tes cibles d'abord, toujours nommées : par leurs coordonnées, ou reconnues dans le catalogue
		const targetName = (id: number) => appState.targets.find(t => t.id === id)?.name ?? '';
		const byTarget = new Map<number, CatalogObject>();
		for (const obj of field.objects) if (obj.targetId != null && !byTarget.has(obj.targetId)) byTarget.set(obj.targetId, obj);
		const targetPositions = new Map<number, { x: number; y: number }>();
		for (const t of field.targets) targetPositions.set(t.id, { x: t.x, y: t.y });
		for (const [id, obj] of byTarget) if (!targetPositions.has(id)) targetPositions.set(id, { x: obj.x, y: obj.y });
		for (const [id, pos] of targetPositions) {
			const name = targetName(id);
			if (!name) continue;
			const obj = byTarget.get(id);
			const shape = ellipse(obj ? { ...obj, x: obj.x, y: obj.y } : { ...pos, majAx: null, minAx: null, posAng: null });
			const r = Math.max(shape.r, 9);
			if (!inView(shape.sx, shape.sy, r)) continue;
			// Le réticule marque le centre ; le contour donne l'étendue
			const mark = Math.min(r, 18);
			const centerInView = inView(shape.sx, shape.sy, 0);
			result.push({
				key: `t${id}`, name, detail: obj ? objectSummary(obj) : 'ta cible', target: true,
				cx: shape.sx, cy: shape.sy, path: shape.path, r, reticle: centerInView ? mark : 0,
				label: place(shape.sx, shape.sy, centerInView ? mark : r, name, true), dim: false
			});
		}

		// Objets du catalogue, du plus visible au plus faible (ordre donné par le serveur), dans le budget
		let labelled = 0, drawn = 0;
		for (const obj of field.objects) {
			if (obj.targetId != null && targetPositions.has(obj.targetId)) continue;
			const shape = ellipse(obj);
			const r = Math.max(shape.r, 5);
			if (!inView(shape.sx, shape.sy, r)) continue;
			// Au-delà du budget : le contour seul, discret, jusqu'à deux fois le budget
			if (drawn >= budget * 2) break;
			const label = labelled < budget ? place(shape.sx, shape.sy, r, obj.name, false) : null;
			if (label) labelled++;
			drawn++;
			result.push({
				key: obj.id, name: obj.name, detail: objectSummary(obj), target: false,
				cx: shape.sx, cy: shape.sy, path: shape.path, r, label, dim: !label
			});
		}
		return result;
	});

	// Objet sous la souris : le plus petit contour qui contient le pointeur (ou à moins de 8 px d'un point)
	let hoveredMark = $derived.by(() => {
		if (!pointer) return null;
		let best: Mark | null = null;
		for (const m of marks) {
			const d = Math.hypot(pointer.sx - m.cx, pointer.sy - m.cy);
			if (d <= Math.max(m.r, 8) && (!best || m.r < best.r)) best = m;
		}
		return best;
	});
	let hoveredKey = $derived(hoveredMark?.key ?? '');
	$effect(() => {
		const m = hoveredMark;
		hovered = m ? `${m.target ? '◆ ' : ''}${m.name}${m.detail ? ' · ' + m.detail : ''}` : '';
	});

	// Réticule d'une cible : quatre coins autour de l'objet (une forme, pas une couleur)
	function reticle(cx: number, cy: number, r: number) {
		const h = r + 4, l = Math.min(10, h * 0.6);
		return [
			`M${cx - h},${cy - h + l}V${cy - h}H${cx - h + l}`,
			`M${cx + h - l},${cy - h}H${cx + h}V${cy - h + l}`,
			`M${cx + h},${cy + h - l}V${cy + h}H${cx + h - l}`,
			`M${cx - h + l},${cy + h}H${cx - h}V${cy + h - l}`
		].join('');
	}

</script>

<svg class="overlay" width={stageW} height={stageH} aria-hidden="true">
	<defs>
		<clipPath id="sky-overlay-image">
			<rect x={visible.left} y={visible.top} width={Math.max(0, visible.right - visible.left)} height={Math.max(0, visible.bottom - visible.top)} />
		</clipPath>
	</defs>
	<g clip-path="url(#sky-overlay-image)">
	{#if grid}
		<g class="grid">
			{#each gridPaths as line, i (i)}
				<path d={line.d} />
			{/each}
		</g>
		<g class="grid-label">
			{#each gridPaths as line, i (i)}
				{#if line.label}
					<text x={line.label.sx} y={line.label.sy} text-anchor={line.kind === 'ra' ? 'middle' : 'start'} dy={line.kind === 'ra' ? 0 : 4}>{line.text}</text>
				{/if}
			{/each}
		</g>
	{/if}

	{#each marks as m (m.key)}
		<g class="mark" class:target={m.target} class:dim={m.dim} class:hover={m.key === hoveredKey}>
			{#if m.path}
				<path d={m.path} class="shape" />
			{:else if !m.target}
				<!-- Objet sans taille connue : une croix -->
				<path d="M{m.cx - 6},{m.cy}h4M{m.cx + 2},{m.cy}h4M{m.cx},{m.cy - 6}v4M{m.cx},{m.cy + 2}v4" class="shape" />
			{/if}
			{#if m.target && m.reticle}
				<path d={reticle(m.cx, m.cy, m.reticle)} class="reticle" />
			{/if}
			{#if m.label}
				<text x={m.label.x} y={m.label.y} text-anchor={m.label.anchor}>{m.name}</text>
			{/if}
		</g>
	{/each}

	</g>

	{#if markers}
		<!-- Nord et est (en haut à gauche), échelle (en bas à gauche), fixes à l'écran -->
		<g class="compass" transform="translate(44, 44)">
			<circle r="30" class="compass-bg" />
			<line x1="0" y1="0" x2={axes.north.x * 24} y2={axes.north.y * 24} class="arrow north" />
			<line x1="0" y1="0" x2={axes.east.x * 18} y2={axes.east.y * 18} class="arrow" />
			<text x={axes.north.x * 36} y={axes.north.y * 36 + 4} text-anchor="middle" class="compass-n">N</text>
			<text x={axes.east.x * 29} y={axes.east.y * 29 + 4} text-anchor="middle">E</text>
		</g>
		<g class="scale" transform="translate(16, {stageH - 18})">
			<rect x="-6" y="-20" width={bar.px + 12} height="28" rx="4" class="compass-bg" />
			<path d="M0,-4V4M0,0H{bar.px}M{bar.px},-4V4" class="bar" />
			<text x={bar.px / 2} y="-8" text-anchor="middle">{bar.label}</text>
		</g>
	{/if}
</svg>

<style>
	.overlay {
		position: absolute;
		inset: 0;
		pointer-events: none;
		font-family: inherit;
		font-size: 11px;
	}
	text {
		fill: white;
		/* Halo sombre : lisible sur une nébuleuse claire comme sur le fond du ciel */
		paint-order: stroke;
		stroke: rgb(0 0 0 / 0.85);
		stroke-width: 3px;
		stroke-linejoin: round;
	}
	.grid path {
		fill: none;
		stroke: rgb(255 255 255 / 0.28);
		stroke-width: 1;
		stroke-dasharray: 4 4;
	}
	.grid-label text {
		font-size: 10px;
		fill: rgb(255 255 255 / 0.8);
	}
	.shape {
		fill: none;
		stroke: rgb(255 255 255 / 0.85);
		stroke-width: 1.2;
	}
	.mark.dim .shape {
		stroke: rgb(255 255 255 / 0.35);
		stroke-dasharray: 3 3;
	}
	.mark.target .shape {
		stroke: #fcd34d;
		stroke-width: 1.4;
	}
	.reticle {
		fill: none;
		stroke: #fcd34d;
		stroke-width: 2.2;
		filter: drop-shadow(0 0 1px black);
	}
	.mark.target text {
		font-weight: 700;
		font-size: 12px;
		fill: #fde68a;
	}
	.mark.hover .shape {
		stroke: white;
		stroke-width: 2.2;
		stroke-dasharray: none;
	}
	.mark.hover text {
		text-decoration: underline;
	}
	.compass-bg {
		fill: rgb(0 0 0 / 0.55);
	}
	.arrow {
		stroke: white;
		stroke-width: 1.6;
	}
	.arrow.north {
		stroke-width: 2.6;
	}
	.compass-n {
		font-weight: 700;
	}
	.bar {
		fill: none;
		stroke: white;
		stroke-width: 2;
	}
</style>

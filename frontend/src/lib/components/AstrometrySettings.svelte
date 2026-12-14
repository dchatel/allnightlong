<script lang="ts">
	import { apiFetch, appState, formatBytes } from '$lib/state.svelte';
	import { ask, message, open } from '@tauri-apps/plugin-dialog';
	import { onMount } from 'svelte';

	// Section « Astrométrie » des paramètres : ASTAP, installé à la demande (programme en ligne de commande
	// et base d'étoiles D05 téléchargés depuis SourceForge dans le dossier de l'app), ou installation
	// existante. Les actions s'appliquent tout de suite, sans « Enregistrer ».
	interface AstapStatus {
		installed: boolean;
		origin: '' | 'managed' | 'custom' | 'found';
		executable: string;
		databaseDir: string;
		database: string;
		problem: string;
		managedDir: string;
		job: { status: string; done?: number; total?: number; step?: string; error?: string };
	}

	let status = $state<AstapStatus | null>(null);
	let busy = $state(false);
	let error = $state('');
	let poll: ReturnType<typeof setInterval> | null = null;

	async function refresh() {
		try {
			status = await (await apiFetch('/astap/status')).json();
			appState.astapReady = !!status?.installed;
			if (status?.job.status === 'running') watch();
		} catch (err) {
			error = (err as Error).message;
		}
	}

	// Suit l'installation en cours (le téléchargement se fait côté serveur)
	function watch() {
		if (poll) return;
		poll = setInterval(async () => {
			try {
				status = await (await apiFetch('/astap/status')).json();
			} catch {
				return;
			}
			if (status?.job.status !== 'running') {
				clearInterval(poll!);
				poll = null;
				appState.astapReady = !!status?.installed;
				if (status?.job.status === 'error') error = status.job.error ?? 'Installation impossible.';
			}
		}, 400);
	}

	onMount(() => {
		refresh();
		return () => poll && clearInterval(poll);
	});

	async function install() {
		error = '';
		busy = true;
		try {
			const plan = await (await apiFetch('/astap/plan')).json();
			const total = plan.files.reduce((sum: number, f: { size: number | null }) => sum + (f.size ?? 0), 0);
			const lines = plan.files.map((f: { label: string; name: string; size: number | null }) =>
				`• ${f.label}\n   ${f.name}, ${f.size ? formatBytes(f.size) : 'taille inconnue'}`).join('\n');
			const confirmed = await ask(
				`Deux fichiers seront téléchargés depuis ${plan.source}, environ ${formatBytes(total)} en tout :\n\n${lines}\n\n` +
				`Ils seront installés dans :\n${plan.target}\n\nUne seule fois : ensuite, le calage se fait sans connexion.`,
				{ title: 'Installer ASTAP', kind: 'info', okLabel: 'Télécharger et installer', cancelLabel: 'Annuler' }
			);
			if (!confirmed) return;
			await apiFetch('/astap/install', { method: 'POST' });
			await refresh();
			watch();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			busy = false;
		}
	}

	async function useExisting() {
		error = '';
		const folder = await open({ directory: true, title: "Dossier d'ASTAP (avec sa base d'étoiles)" });
		if (!folder || Array.isArray(folder)) return;
		try {
			await apiFetch('/astap/use', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ path: folder })
			});
			await refresh();
		} catch (err) {
			error = (err as Error).message;
		}
	}

	async function remove() {
		if (!status) return;
		const managed = status.origin === 'managed';
		const confirmed = await ask(
			managed
				? `Supprimer ASTAP et sa base d'étoiles du dossier de l'app (${status.managedDir}) ?\nLes calages déjà faits sont gardés.`
				: "Ne plus utiliser ce dossier d'ASTAP ? Rien n'est supprimé sur le disque ; les calages déjà faits sont gardés.",
			{ title: managed ? 'Désinstaller ASTAP' : "Oublier ce dossier d'ASTAP", kind: 'warning', okLabel: managed ? 'Désinstaller' : 'Oublier', cancelLabel: 'Annuler' }
		);
		if (!confirmed) return;
		try {
			await apiFetch('/astap/uninstall', { method: 'POST' });
			await refresh();
		} catch (err) {
			await message((err as Error).message, { title: 'ASTAP', kind: 'error' });
		}
	}

	let job = $derived(status?.job);
	let running = $derived(job?.status === 'running');
	let percent = $derived(job?.total ? Math.floor(((job.done ?? 0) / job.total) * 100) : 0);
	const ORIGINS: Record<string, string> = {
		managed: "installé par l'app",
		custom: 'dossier choisi',
		found: 'installation trouvée sur cet ordinateur'
	};
</script>

<section class="space-y-4">
	<h3 class="section-title">Astrométrie</h3>
	<p class="text-xs text-surface-300 leading-relaxed">
		Le calage d'une image (position, échelle et orientation sur le ciel) sert à la superposer sur la carte du ciel et à
		retrouver les objets de son champ. Une image du Seestar se cale avec son FITS d'origine ; pour une image sans FITS
		(JPG ou TIFF retraité, autre instrument), l'app utilise <strong class="text-white">ASTAP</strong>, un logiciel libre
		de Han Kleijn qui reconnaît les étoiles, hors ligne.
	</p>

	{#if !status}
		<p class="text-xs text-surface-400">{error || 'Recherche d’ASTAP…'}</p>
	{:else if running}
		<div class="space-y-2">
			<p class="text-xs text-white font-bold">Installation d'ASTAP en cours…</p>
			<div class="h-2 rounded bg-[#26262b] overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
				<div class="h-full bg-surface-200" style="width: {percent}%"></div>
			</div>
			<p class="text-[11px] text-surface-300 tabular-nums">
				{job?.step} · {percent} %{#if job?.total} ({formatBytes(job.done ?? 0)} sur {formatBytes(job.total)}){/if}
			</p>
			<p class="text-[11px] text-surface-400">Vous pouvez fermer les paramètres : l'installation continue.</p>
		</div>
	{:else if status.installed}
		<div class="rounded border border-[#3f3f46] bg-[#18181b] px-4 py-3 space-y-1.5">
			<p class="text-sm text-white"><strong>✓ ASTAP est prêt</strong> · base d'étoiles {status.database}</p>
			<p class="text-[11px] text-surface-300">{ORIGINS[status.origin] ?? ''}</p>
			<p class="text-[11px] text-surface-400 break-all font-mono select-text">{status.executable}</p>
			{#if status.databaseDir}<p class="text-[11px] text-surface-400 break-all font-mono select-text">{status.databaseDir}</p>{/if}
		</div>
		<p class="text-xs text-surface-300">
			Pour caler une image : rapport en modification, image choisie, « Caler avec ASTAP ».
			{#if status.database === 'D05'}La base D05 convient aux champs de 0,6° et plus (Seestar : 0,7° × 1,3°) ; une image très recadrée peut ne pas se caler.{/if}
		</p>
		<div class="flex flex-wrap gap-2">
			{#if status.origin === 'managed'}
				<button onclick={remove} class="btn-secondary text-xs">Désinstaller ASTAP</button>
			{:else if status.origin === 'custom'}
				<button onclick={remove} class="btn-secondary text-xs">Ne plus utiliser ce dossier</button>
			{/if}
			{#if status.origin !== 'managed'}
				<button onclick={install} disabled={busy} class="btn-secondary text-xs disabled:opacity-40">Installer la version de l'app…</button>
			{/if}
			<button onclick={useExisting} class="btn-secondary text-xs">Utiliser une autre installation…</button>
		</div>
	{:else}
		<div class="rounded border border-dashed border-[#52525b] px-4 py-3 space-y-1">
			<p class="text-sm text-white"><strong>ASTAP n'est pas installé</strong></p>
			{#if status.problem}<p class="text-[11px] text-surface-300">{status.problem} ({status.executable})</p>{/if}
			<p class="text-[11px] text-surface-300">
				L'installation télécharge depuis SourceForge la version en ligne de commande d'ASTAP (moins de 2 Mo) et sa base
				d'étoiles D05 (environ 100 Mo), une seule fois. Rien n'est installé ailleurs que dans le dossier de l'app, et aucun
				droit d'administrateur n'est demandé.
			</p>
		</div>
		<div class="flex flex-wrap gap-2">
			<button onclick={install} disabled={busy} class="btn-primary text-xs disabled:opacity-40">{busy ? 'Préparation…' : 'Installer ASTAP…'}</button>
			<button onclick={useExisting} class="btn-secondary text-xs">Utiliser une installation existante…</button>
		</div>
	{/if}

	{#if error}
		<p class="text-xs text-amber-200 border border-amber-700/60 rounded px-3 py-2">⚠ {error}</p>
	{/if}

	<p class="text-[11px] text-surface-500">
		ASTAP, Astrometric STAcking Program : Han Kleijn, hnsky.org, licence MPL 2.0. Bases d'étoiles tirées de Gaia (ESA).
		Non embarqué dans l'app : téléchargé à votre demande depuis le site officiel du projet.
	</p>
</section>

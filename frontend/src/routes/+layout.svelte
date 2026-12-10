<script lang="ts">
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { dev } from '$app/environment';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { onMount } from 'svelte';
	import { check } from '@tauri-apps/plugin-updater';
	import { ask, message } from '@tauri-apps/plugin-dialog';
	import { relaunch } from '@tauri-apps/plugin-process';
	import TitleBar from '$lib/components/TitleBar.svelte';
	import { Command } from '@tauri-apps/plugin-shell';

	import { appState, backendToken } from '$lib/state.svelte';

	let { children } = $props();

  	const appWindow = getCurrentWindow();
	let isMaximized = $state(false);

	async function checkForUpdates(manual: boolean) {
		try {
			const update = await check();
			if (update?.available) {
				const confirmed = await ask(
					`Une version ${update.version} est disponible (publiée le ${update.date}). Voulez-vous l'installer ?`,
					{ title: 'Mise à jour disponible', kind: 'info' }
				);

				if (confirmed) {
					await update.downloadAndInstall();
					await relaunch();
				}
			} else if (manual) {
				await message("Votre version est déjà à jour.", { title: "Pas de mise à jour", kind: "info" });
			}
		} catch (error) {
			console.error("Erreur updater:", error);
		}
	}

	onMount(() => {
		let unlisten: () => void;
		let unlistenClose: () => void;
		let pythonChild: any;

		async function initializeApp() {
			// Démarrer le backend Python
			if(!dev) {
				try {
					const command = Command.sidecar("bin/allnightlong-backend", [], {
						env: { ALLNIGHTLONG_TOKEN: backendToken }
					});
					command.stdout.on('data', (line) => appState.readBackendOutput(line));
					command.stderr.on('data', (line) => appState.logBackendOutput(line));
					command.on('error', (error) => appState.logBackendOutput(error));
					command.on('close', ({ code }) => {
						appState.backendFailed(`Le serveur local s'est arrêté (code ${code}).`);
					});
					pythonChild = await command.spawn();
					console.log("Backend démarré avec PID:", pythonChild.pid);
				} catch (error) {
					console.error("Impossible de démarrer le backend:", error);
					appState.backendFailed(`Impossible de lancer le serveur local : ${error}`);
				}
			} else {
				console.log("Mode développement : le backend doit être démarré manuellement.");
			}

			// Sans await : une mise à jour doit rester possible même si le backend ne démarre pas
			appState.waitForBackend();

			// Alt+F4 ou fermeture depuis la barre des tâches : même chemin que le bouton ✕ (sauvegarde, arrêt du backend)
			try {
				unlistenClose = await appWindow.onCloseRequested((event) => {
					event.preventDefault();
					appState.closeApp();
				});
			} catch (error) {
				console.error("Erreur lors de l'écoute de la fermeture:", error);
			}

			// Gérer le resize de la fenêtre
			try {
				isMaximized = await appWindow.isMaximized();
				unlisten = await appWindow.onResized(async () => {
					isMaximized = await appWindow.isMaximized();
				});
			} catch (error) {
				console.error("Erreur lors de l'écoute du redimensionnement:", error);
			}

			// Vérifier les mises à jour
			try {
				await checkForUpdates(false);
			} catch (error) {
				console.error("Erreur lors de la vérification des mises à jour:", error);
			}
		}

		initializeApp();

		return () => {
			if (unlisten) unlisten();
			if (unlistenClose) unlistenClose();
			if (pythonChild) {
				pythonChild.kill();
			}
		}
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div
	class="app-container"
	class:is-maximized={isMaximized}
>
	<div class="app-shell" class:is-maximized={isMaximized}>
		<TitleBar {isMaximized} />
		
		<main class="flex-1 overflow-y-auto p-4 relative">
			{#if appState.backendError && !appState.isBackendReady}
				<!-- ÉCHEC DU DÉMARRAGE : ces lignes permettent un diagnostic à distance -->
				<div class="absolute inset-0 flex flex-col justify-center gap-3 bg-[#121214] z-50 p-8 text-white">
					<h2 class="text-xl font-bold">L'application n'a pas pu démarrer</h2>
					<p class="text-sm text-surface-300 break-words">{appState.backendError}</p>
					<p class="text-sm text-surface-300">Faites une capture de cet écran pour obtenir de l'aide.</p>
					{#if appState.backendLog.length > 0}
						<pre class="text-xs text-surface-400 bg-black/40 rounded p-3 overflow-auto max-h-64 whitespace-pre-wrap break-all select-text">{appState.backendLog.join('\n')}</pre>
					{/if}
				</div>
			{:else if !appState.isBackendReady}
				<!-- ÉCRAN DE CHARGEMENT PENDANT L'EXTRACTION PYTHON -->
				<div class="absolute inset-0 flex flex-col items-center justify-center bg-[#121214] z-50">
					<span class="text-6xl mb-6 animate-bounce">🔭</span>
					<h2 class="text-xl font-bold text-white tracking-[0.2em] font-['Orbitron'] mb-2 uppercase">All Night Long</h2>
					<div class="flex items-center space-x-2 text-surface-400 text-xs tracking-widest uppercase font-bold animate-pulse">
						<span class="w-2 h-2 rounded-full bg-indigo-500"></span>
						<span>Allumage des instruments...</span>
					</div>
				</div>
			{:else}
				<!-- L'INTERFACE PRINCIPALE -->
				{@render children()}
			{/if}
		</main>
	</div>
</div>

<style>
	:global(body) {
		margin: 0;
		overflow: hidden;
		background: transparent;
	}

	.app-container {
		width: 100vw;
		height: 100vh;
		padding: 4px;
		display: flex;
		background: transparent;
	}

	.app-container.is-maximized {
		padding: 0;
	}

	.app-shell {
		flex: 1;
		display: flex;
		flex-direction: column;
		background-color: #121214;
		border: 1px solid #333;
		border-radius: 8px;
		box-shadow: 0 2px 5px rgba(0, 0, 0, 0.8);
		overflow: hidden;
	}

	.app-shell.is-maximized {
		border-radius: 0;
		border: none;
		box-shadow: none;
	}
</style>

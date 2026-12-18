/**
 * Game Toolkit systems demo.
 *
 * Wires every toolkit module together in one small sandbox: procedural island, physics props,
 * third/first-person robot, NPC guards on a navmesh, crystals + inventory, campfire particles,
 * shaders, day/night lighting, synthesized audio, menus, save/load, perf tools and optional
 * multiplayer. `window.__demo` exposes internals for automated browser tests.
 */
import { Vector3 } from 'three';
import { AssetManager, Game } from '@gtk/core';
import { InputSystem } from '@gtk/input';
import { PhysicsWorld } from '@gtk/physics';
import { NavigationSystem } from '@gtk/navigation';
import { CameraDirector } from '@gtk/camera';
import { DayNightCycle, LightingRig, type ShadowQuality } from '@gtk/lighting';
import { ParticleSystem, PostProcessing, ShaderClock } from '@gtk/effects';
import { AnimationSystem } from '@gtk/animation';
import { AIManager } from '@gtk/ai';
import { InteractionSystem, Inventory, ItemRegistry } from '@gtk/gameplay';
import { AudioManager, SfxPresets, synthAmbientLoop, synthDataURI, type SoundDefinition } from '@gtk/audio';
import { MemoryBackend, SaveManager, createDefaultBackend } from '@gtk/save';
import { PerformanceMonitor, QUALITY_PRESETS, detectQuality, type QualityLevel } from '@gtk/perf';
import { ConfirmDialog, InventoryScreen, LoadingScreen, MenuScreen, Screen, Settings, SettingsScreen, UIManager, h, type MenuItem, type MinimapMarker } from '@gtk/ui';
import type { System } from '@gtk/core';
import { buildWorld, CAMPFIRE_POS, PORTAL_POS, SPAWN, type Crystal } from './world.ts';
import { Player } from './player.ts';
import { spawnNPCs, updateGuardAnimations } from './npcs.ts';
import { defaultServerUrl, joinMultiplayer, type NetSession } from './net.ts';

const params = new URLSearchParams( location.search );

const settings = new Settings( params.has( 'fresh' ) ? null : 'gtk-demo:settings', {
	quality: detectQuality() as string,
	master: 0.8,
	music: 0.4,
	sfx: 0.9,
	fov: 70,
	sensitivity: 1,
	invertY: false,
	showFps: false,
	adaptive: true,
	name: `Robot-${Math.floor( Math.random() * 900 + 100 )}`
} );

const TIPS = [
	'WASD / left stick to move, mouse / right stick to look, Space to jump, Shift to sprint.',
	'V switches between third- and first-person. E (or F) interacts. Click / right trigger punches crates.',
	'F5 quick-saves and F9 quick-loads. Your settings are stored automatically.',
	'Press N to skip ahead three hours and watch the day/night lighting blend.',
	'F3 toggles the performance overlay, F4 the physics wireframe, G the navmesh.'
];

async function main(): Promise<void> {

	// `?quality=low|medium|high|ultra` overrides the stored setting (handy for slow devices / CI).
	if ( params.get( 'quality' ) && params.get( 'quality' )! in QUALITY_PRESETS ) settings.set( 'quality', params.get( 'quality' )! );
	const quality = ( settings.get( 'quality' ) in QUALITY_PRESETS ? settings.get( 'quality' ) : 'high' ) as QualityLevel;
	const preset = QUALITY_PRESETS[ quality ];
	const game = new Game( { container: document.getElementById( 'app' )!, antialias: preset.antialias, maxPixelRatio: preset.maxPixelRatio, far: preset.drawDistance, fov: settings.get( 'fov' ), preserveDrawingBuffer: params.has( 'test' ) } );

	// ------------------------------------------------------------ input + UI first (loading screen)
	const inputSystem = await game.addSystem( new InputSystem( { invertY: settings.get( 'invertY' ), touch: { force: params.has( 'touch' ) } } ) );
	const input = inputSystem.input;
	input.mouseSensitivity *= settings.get( 'sensitivity' );
	input.rebind( 'quicksave', [ 'Key:F5' ] );
	input.rebind( 'quickload', [ 'Key:F9' ] );
	input.rebind( 'perfOverlay', [ 'Key:F3' ] );
	input.rebind( 'physicsDebug', [ 'Key:F4' ] );
	input.rebind( 'navDebug', [ 'Key:KeyG' ] );
	input.rebind( 'timeSkip', [ 'Key:KeyN' ] );
	input.rebind( 'emote', [ 'Key:KeyT', 'Pad:12' ] );

	const ui = await game.addSystem( new UIManager( { input } ) );
	ui.hud.hide();
	const loading = new LoadingScreen( 'Game Toolkit', TIPS );
	ui.push( loading );
	game.start();

	// ------------------------------------------------------------ heavy async setup (WASM + assets in parallel)
	const assets = new AssetManager();
	loading.setProgress( 0.05, 'Loading physics, navigation and models…' );
	const [ physics, nav, gltf ] = await Promise.all( [ PhysicsWorld.create(), NavigationSystem.create(), loadRobot( assets ) ] );
	await game.addSystem( physics );
	await game.addSystem( nav );
	loading.setProgress( 0.35, 'Generating island…' );

	const particles = await game.addSystem( new ParticleSystem() );
	particles.density = preset.particleDensity;
	await game.addSystem( new ShaderClock() );
	const director = await game.addSystem( new CameraDirector() );
	const rig = await game.addSystem( new LightingRig( { preset: 'day', shadows: preset.shadows as ShadowQuality } ) );
	const dayNight = await game.addSystem( new DayNightCycle( rig, { dayLength: 360, startHour: 15 } ) );
	const animation = await game.addSystem( new AnimationSystem() );
	const ai = await game.addSystem( new AIManager() );
	const audio = await game.addSystem( new AudioManager() );
	const perf = await game.addSystem( new PerformanceMonitor( { overlay: settings.get( 'showFps' ), adaptiveResolution: settings.get( 'adaptive' ) ? { targetFps: 55, minScale: 0.6 } : false } ) );
	const post = await game.addSystem( new PostProcessing( { bloom: { strength: 0.45, radius: 0.5, threshold: 0.82 }, vignette: true } ) );

	await nextFrame();
	const world = buildWorld( game.scene, physics, particles, preset.detailDensity );
	loading.setProgress( 0.55, 'Baking navmesh…' );
	await nextFrame();
	const t0 = performance.now();
	const navOk = nav.build( world.navSources, { cellSize: 0.35, cellHeight: 0.2, agentRadius: 0.45, agentHeight: 1.8, agentMaxClimb: 0.45, agentMaxSlope: 40 } );
	const navMs = Math.round( performance.now() - t0 );
	if ( ! navOk ) console.warn( '[demo] navmesh generation failed' );

	loading.setProgress( 0.7, 'Spawning characters…' );
	const player = new Player( { game, input, physics, director, animation, audio, particles, gltf, spawn: SPAWN } );
	await player.init();
	rig.followTarget = player.model;
	const npcs = spawnNPCs( { scene: game.scene, ai, nav, physics, animation, audio, gltf, player, heightAt: world.heightAt } );

	// ------------------------------------------------------------ audio (synthesized, no asset files)
	loading.setProgress( 0.8, 'Synthesizing audio…' );
	await nextFrame();
	const sfx: Record<string, SoundDefinition> = {};
	for ( const [ id, p ] of Object.entries( SfxPresets ) ) sfx[ id ] = { src: synthDataURI( p ), format: [ 'wav' ], bus: id === 'click' || id === 'hover' ? 'ui' : 'sfx' };
	sfx.crackle = { ...sfx.crackle, bus: 'ambient', loop: true, refDistance: 2, maxDistance: 25 };
	sfx.music = { src: synthAmbientLoop( { seconds: 16, seed: 7 } ), format: [ 'wav' ], bus: 'music', loop: true };
	await audio.loadAll( sfx ).catch( ( e ) => console.warn( '[demo] audio failed to load', e ) );

	// ------------------------------------------------------------ gameplay: items, inventory, interaction
	const items = new ItemRegistry().register(
		{ id: 'crystal', name: 'Sky Crystal', icon: '💎', maxStack: 50, rarity: 'rare', description: 'Hums faintly. Collect them all.', weight: 0.1 },
		{ id: 'potion', name: 'Health Potion', icon: '🧪', maxStack: 5, rarity: 'uncommon', description: 'Restores 40 HP.', data: { heal: 40 }, weight: 0.3 }
	);
	const inventory = new Inventory( items, { slots: 16 } );
	inventory.add( 'potion', 2 );
	const useSlot = ( index: number ) => {

		const stack = inventory.slots[ index ];
		if ( ! stack ) return;
		const heal = items.get( stack.id ).data?.heal as number | undefined;
		if ( heal && player.health.current < player.health.max && ! player.health.dead ) {

			inventory.takeFromSlot( index, 1 );
			player.health.heal( heal );
			audio.play( 'powerup', { volume: 0.5 } );
			particles.burst( 'heal', player.position.clone().setY( player.position.y + 1 ), 30 );

		}

	};

	const interaction = await game.addSystem( new InteractionSystem( {
		origin: () => player.view === 'first' ? player.first.eyePosition : player.position.clone().setY( player.position.y + 1 ),
		facing: () => player.facingDirection,
		pressed: () => input.wasPressed( 'interact' ) && ! player.health.dead
	} ) );

	let net: NetSession | null = null;
	const crystalRespawns = new Map<Crystal, number>();
	const setCrystal = ( c: Crystal, available: boolean ) => {

		c.available = available;
		c.mesh.visible = available;
		if ( available ) c.mesh.scale.set( 1, 1.6, 1 );

	};
	const collectCrystal = ( c: Crystal ) => {

		inventory.add( 'crystal', 1 );
		audio.play( 'coin', { volume: 0.6 } );
		particles.burst( 'magic', c.mesh.getWorldPosition( new Vector3() ), 40 );
		ui.hud.toast( `+1 Sky Crystal (${inventory.count( 'crystal' )})`, 'success' );

	};
	for ( const c of world.crystals ) {

		interaction.add( {
			object: c.mesh, prompt: 'Collect crystal', range: 2.4,
			get enabled() { return c.available; },
			onInteract: () => {

				if ( net ) {

					net.client.send( 'pickup', { itemId: c.id } ); // server validates range & broadcasts
					return;

				}

				setCrystal( c, false );
				collectCrystal( c );
				crystalRespawns.set( c, 20 );

			}
		} );

	}

	interaction.add( {
		object: world.portal.children[ 1 ], prompt: 'Activate portal', range: 3.5,
		onInteract: () => {

			audio.play( 'powerup' );
			particles.burst( 'sparks', PORTAL_POS.clone().setY( PORTAL_POS.y + 2 ), 80 );
			const p = PORTAL_POS;
			director.playPath( [
				{ position: new Vector3( p.x + 6, p.y + 3, p.z + 6 ), lookAt: p.clone().setY( p.y + 2 ), duration: 0 },
				{ position: new Vector3( p.x - 6, p.y + 5, p.z + 4 ), lookAt: p.clone().setY( p.y + 2 ), duration: 2.2, ease: 'sine.inOut' },
				{ position: new Vector3( 0, 40, 40 ), lookAt: new Vector3( 0, 0, 0 ), duration: 2.4, fov: 55, ease: 'power2.inOut' }
			], { returnTransition: 0.8 } );

		}
	} );
	const campfireTarget = new Vector3().copy( CAMPFIRE_POS ).setY( CAMPFIRE_POS.y + 0.4 );
	const campfireAnchor = world.campfireLight.parent!;
	interaction.add( {
		object: campfireAnchor, prompt: () => player.health.current < player.health.max ? 'Rest (heal)' : 'Warm your hands', range: 2.6,
		onInteract: () => {

			player.health.heal( 100 );
			particles.burst( 'sparks', campfireTarget, 30 );
			audio.play( 'powerup', { volume: 0.4 } );

		}
	} );
	interaction.events.on( 'focus', ( it ) => ui.hud.setPrompt( it ? interaction.promptText( it ) : null, input.labelFor( 'interact' ) ) );

	// ------------------------------------------------------------ HUD
	ui.hud.addBar( 'hp', 'HP' );
	const refreshHotbar = () => ui.hud.setHotbar( inventory.slots.slice( 0, 4 ).map( ( s ) => s ? { icon: items.get( s.id ).icon, count: s.count, rarity: items.get( s.id ).rarity } : null ) );
	inventory.events.on( 'changed', refreshHotbar );
	refreshHotbar();
	player.health.events.on( 'died', () => {

		ui.hud.toast( 'You were knocked out…', 'danger' );
		player.animator.play( 'death', { loop: false, hold: true } );
		audio.play( 'error' );
		setTimeout( () => player.respawn(), 2500 );

	} );

	// ------------------------------------------------------------ save / load
	const saves = new SaveManager( {
		gameId: 'gtk-demo', version: 2,
		// v1 saves stored health as 0..1; v2 stores HP.
		migrations: { 1: ( d ) => ( { ...d, player: { ...( d.player as object ), hp: ( ( d.player as { hp: number } ).hp ?? 1 ) * 100 } } ) },
		backend: params.has( 'test' ) ? new MemoryBackend() : createDefaultBackend()
	} );
	saves.register( 'player', {
		save: () => ( { pos: player.position.toArray(), hp: player.health.current, view: player.view } ),
		load: ( d: { pos: [ number, number, number ]; hp: number; view: 'third' | 'first' } ) => {

			player.body.teleport( new Vector3().fromArray( d.pos ) );
			player.health.revive( 1 );
			player.health.current = Math.max( 1, Math.min( player.health.max, d.hp ) );
			player.setView( d.view );

		}
	} );
	saves.register( 'inventory', { save: () => inventory.serialize(), load: ( d ) => inventory.deserialize( d ) } );
	saves.register( 'world', {
		save: () => ( { hour: dayNight.hour, crystals: world.crystals.filter( ( c ) => ! c.available ).map( ( c ) => c.id ) } ),
		load: ( d: { hour: number; crystals: string[] } ) => {

			dayNight.setHour( d.hour );
			if ( ! net ) for ( const c of world.crystals ) {

				setCrystal( c, ! d.crystals.includes( c.id ) );
				if ( ! c.available ) crystalRespawns.set( c, 20 ); else crystalRespawns.delete( c );

			}

		}
	} );
	saves.events.on( 'saved', ( s ) => ui.hud.toast( `Saved (${s.slot})`, 'success' ) );
	saves.events.on( 'loaded', ( s ) => ui.hud.toast( `Loaded (${s.slot})`, 'success' ) );
	saves.events.on( 'error', ( e ) => ui.hud.toast( `Load failed: ${e.error.message}`, 'danger' ) );
	const stopAutosave = saves.startAutosave( 120, 'autosave' );

	// ------------------------------------------------------------ settings application
	const applyQuality = ( q: QualityLevel ) => {

		const p = QUALITY_PRESETS[ q ];
		rig.setShadowQuality( p.shadows as ShadowQuality );
		particles.density = p.particleDensity;
		post.setEnabled( p.postProcessing );
		if ( post.bloom ) post.bloom.enabled = p.bloom;
		if ( ! settings.get( 'adaptive' ) ) game.setPixelRatioScale( p.pixelRatio );

	};
	applyQuality( quality );
	settings.bind( 'quality', ( v ) => applyQuality( v as QualityLevel ) );
	const applyAudio = () => {

		audio.setBusVolume( 'master', settings.get( 'master' ) );
		audio.setBusVolume( 'music', settings.get( 'music' ) );
		audio.setBusVolume( 'sfx', settings.get( 'sfx' ) );
		audio.setBusVolume( 'ambient', settings.get( 'sfx' ) * 0.8 );

	};
	applyAudio();
	for ( const k of [ 'master', 'music', 'sfx' ] as const ) settings.bind( k, applyAudio );
	settings.bind( 'fov', ( v ) => {

		player.thirdCam.fov = v;
		player.firstCam.fov = v + 5;

	} );
	player.thirdCam.fov = settings.get( 'fov' );
	settings.bind( 'sensitivity', ( v ) => input.mouseSensitivity = 0.0022 * v );
	settings.bind( 'invertY', ( v ) => input.invertY = v );
	settings.bind( 'showFps', ( v ) => perf.visible = v );

	// ------------------------------------------------------------ menus
	const settingsScreen = () => new SettingsScreen( settings, [
		{ type: 'header', label: 'Audio' },
		{ type: 'slider', key: 'master', label: 'Master volume', min: 0, max: 1, step: 0.05, format: pct },
		{ type: 'slider', key: 'music', label: 'Music', min: 0, max: 1, step: 0.05, format: pct },
		{ type: 'slider', key: 'sfx', label: 'Effects', min: 0, max: 1, step: 0.05, format: pct },
		{ type: 'header', label: 'Graphics' },
		{ type: 'select', key: 'quality', label: 'Quality', options: [ 'low', 'medium', 'high', 'ultra' ].map( ( v ) => ( { value: v, label: v[ 0 ].toUpperCase() + v.slice( 1 ) } ) ) },
		{ type: 'slider', key: 'fov', label: 'Field of view', min: 55, max: 100, step: 1, format: ( v ) => `${v}°` },
		{ type: 'toggle', key: 'adaptive', label: 'Adaptive resolution (restart)' },
		{ type: 'toggle', key: 'showFps', label: 'Performance overlay' },
		{ type: 'header', label: 'Controls' },
		{ type: 'slider', key: 'sensitivity', label: 'Look sensitivity', min: 0.2, max: 3, step: 0.1, format: ( v ) => `${v.toFixed( 1 )}×` },
		{ type: 'toggle', key: 'invertY', label: 'Invert look Y' }
	] );

	const loadMenu = async () => {

		const slots = await saves.list();
		const entries: MenuItem[] = slots.map( ( s ) => ( {
			label: `${s.slot} — ${new Date( s.timestamp ).toLocaleString()}`,
			action: async () => {

				ui.clear();
				await saves.load( s.slot ).catch( () => undefined );
				startPlaying();

			}
		} ) );
		entries.push( { label: 'Back', action: () => ui.pop() } );
		ui.push( new MenuScreen( 'Load game', entries, { subtitle: slots.length ? 'Choose a save slot' : 'No saves yet' } ) );

	};

	let playing = false;
	const startPlaying = () => {

		ui.clear();
		ui.hud.show();
		if ( ! playing ) {

			playing = true;
			audio.playMusic( 'music', 2 );
			audio.play( 'crackle', { position: CAMPFIRE_POS, volume: 0.9 } );

		}

		game.canvas.focus();
		input.requestPointerLock();

	};

	const startMultiplayer = async () => {

		const url = defaultServerUrl();
		ui.toast( `Connecting to ${url}…` );
		try {

			net = await joinMultiplayer( url, {
				scene: game.scene, gltf, animation, player, name: settings.get( 'name' ),
				onItem: ( id, available ) => {

					const c = world.crystals.find( ( x ) => x.id === id );
					if ( c ) setCrystal( c, available );

				},
				onPickedUp: ( msg, byMe ) => {

					const c = world.crystals.find( ( x ) => x.id === msg.itemId );
					if ( byMe && c ) collectCrystal( c );

				},
				onPlayers: ( n ) => ui.hud.setDebug( `Online · ${n} player${n === 1 ? '' : 's'} · ${Math.round( net?.client.rtt ?? 0 )} ms` )
			} );
			// The server owns the crystals now: hide until it reports them.
			crystalRespawns.clear();
			for ( const c of world.crystals ) setCrystal( c, net.client.state.items.has( c.id ) );
			net.client.events.on( 'left', () => {

				net = null;
				ui.hud.setDebug( null );
				ui.hud.toast( 'Disconnected from server', 'danger' );
				for ( const c of world.crystals ) setCrystal( c, true );

			} );
			ui.hud.toast( 'Joined multiplayer room', 'success' );
			startPlaying();

		} catch ( e ) {

			console.warn( '[demo] multiplayer failed', e );
			ui.toast( 'Server not reachable. Start it with "npm run server".', 'danger', 5 );

		}

	};

	const mainMenu = () => new MenuScreen( 'Game Toolkit', [
		{ label: 'Play', primary: true, action: startPlaying },
		{ label: 'Multiplayer', action: startMultiplayer, hint: defaultServerUrl() },
		{ label: 'Load game', action: loadMenu },
		{ label: 'Settings', action: () => ui.push( settingsScreen() ) },
		{ label: 'Controls', action: () => ui.push( new ControlsScreen( input ) ) }
	], { subtitle: 'Integrated systems demo', footer: `three.js · Rapier · Recast · Yuka · Howler · GSAP · Colyseus — navmesh ${navMs} ms`, canGoBack: false } );

	const pauseMenu = () => new MenuScreen( 'Paused', [
		{ label: 'Resume', primary: true, action: startPlaying },
		{ label: 'Inventory', action: () => ui.push( inventoryScreen() ) },
		{ label: 'Save game', action: () => void saves.save( 'slot1', { crystals: inventory.count( 'crystal' ) } ) },
		{ label: 'Load game', action: loadMenu },
		{ label: 'Settings', action: () => ui.push( settingsScreen() ) },
		{ label: 'Controls', action: () => ui.push( new ControlsScreen( input ) ) },
		...( net ? [ { label: 'Leave multiplayer', action: () => void net?.leave() } ] : [] ),
		{ label: 'Quit to title', danger: true, action: async () => {

			if ( await ConfirmDialog.ask( ui, 'Quit to title?', 'Unsaved progress since the last save will be lost.', { confirm: 'Quit', danger: true } ) ) {

				ui.clear();
				ui.hud.hide();
				ui.push( mainMenu() );

			}

		} }
	], { onBack: startPlaying } );

	const inventoryScreen = () => new InventoryScreen( inventory, { title: 'Inventory', columns: 4, onUse: useSlot } );

	// ------------------------------------------------------------ per-frame game script
	let debugPhysics = false, debugNav = false, minimapTimer = 0;
	const markers: MinimapMarker[] = [];
	const script: System = {
		name: 'demoScript',
		priority: 700,
		update: ( dt ) => {

			if ( ! playing ) return;
			if ( ! ui.top ) {

				if ( input.wasPressed( 'pause' ) ) {

					input.exitPointerLock();
					ui.push( pauseMenu() );

				} else if ( input.wasPressed( 'inventory' ) ) {

					input.exitPointerLock();
					ui.push( inventoryScreen() );

				}

			}

			if ( input.wasPressed( 'toggleCamera' ) ) {

				player.setView( player.view === 'third' ? 'first' : 'third' );
				interaction.mode = player.view === 'first' ? 'look' : 'nearest';
				ui.hud.setCrosshair( player.view === 'first' );

			}

			if ( input.wasPressed( 'emote' ) ) player.animator.play( 'wave', { loop: false, fade: 0.15 } );
			for ( let i = 0; i < 4; i ++ ) if ( input.wasPressed( `hotbar${i + 1}` ) ) useSlot( i );
			if ( input.wasPressed( 'quicksave' ) ) void saves.save( 'quick' );
			if ( input.wasPressed( 'quickload' ) ) void saves.load( 'quick' ).catch( () => undefined );
			if ( input.wasPressed( 'perfOverlay' ) ) settings.set( 'showFps', ! settings.get( 'showFps' ) );
			if ( input.wasPressed( 'physicsDebug' ) ) physics.setDebug( debugPhysics = ! debugPhysics );
			if ( input.wasPressed( 'navDebug' ) ) nav.setDebug( debugNav = ! debugNav );
			if ( input.wasPressed( 'timeSkip' ) ) {

				dayNight.setHour( ( dayNight.hour + 3 ) % 24 );
				ui.hud.toast( `Time: ${String( Math.floor( dayNight.hour ) ).padStart( 2, '0' )}:00` );

			}

			player.update( dt );
			updateGuardAnimations( npcs.guards );
			// campfire flicker
			world.campfireLight.intensity = 16 + Math.sin( performance.now() * 0.013 ) * 2 + Math.random() * 2;

			for ( const [ c, t ] of crystalRespawns ) {

				const left = t - dt;
				if ( left <= 0 ) {

					crystalRespawns.delete( c );
					setCrystal( c, true );

				} else crystalRespawns.set( c, left );

			}

			if ( player.position.y < - 15 ) player.respawn();
			ui.hud.setBar( 'hp', player.health.ratio );
			net?.update();

			minimapTimer -= dt;
			if ( minimapTimer <= 0 ) {

				minimapTimer = 0.1;
				markers.length = 0;
				markers.push( { x: player.position.x, z: player.position.z, color: '#ffffff', size: 5, yaw: player.third.facing } );
				for ( const g of npcs.guards ) markers.push( { x: g.npc.position.x, z: g.npc.position.z, color: g.npc.canSeeTarget ? '#ff3b3b' : '#ff9a5a', size: 4 } );
				for ( const c of npcs.critters ) markers.push( { x: c.position.x, z: c.position.z, color: '#9bff7a', size: 3 } );
				for ( const c of world.crystals ) if ( c.available ) markers.push( { x: c.mesh.parent!.position.x, z: c.mesh.parent!.position.z, color: '#5ff3ff', size: 3 } );
				if ( net ) for ( const e of net.remotes.entities.values() ) markers.push( { x: e.object.position.x, z: e.object.position.z, color: '#ffd84a', size: 4 } );
				markers.push( { x: PORTAL_POS.x, z: PORTAL_POS.z, color: '#a98bff', size: 4 } );
				ui.hud.minimap.draw( player.position, director.yaw, markers );

			}

		}
	};
	await game.addSystem( script );

	loading.setProgress( 1, 'Ready' );
	await new Promise( ( r ) => setTimeout( r, 250 ) );
	ui.replace( mainMenu() );
	if ( params.has( 'autoplay' ) ) startPlaying();

	// ------------------------------------------------------------ test / debug hooks
	Object.assign( window, {
		__demo: {
			game, input, ui, physics, nav, ai, audio, particles, director, rig, dayNight, perf, post, interaction,
			player, npcs, world, inventory, saves, settings, navOk, navMs,
			get net() { return net; },
			get playing() { return playing; },
			startPlaying, startMultiplayer, stopAutosave,
			state: () => ( {
				playing,
				simTime: game.loop.elapsed,
				cameraYaw: director.yaw,
				paused: game.paused,
				// class names are minified in builds: report the visible title instead
				screen: ui.top ? ( ui.top as { title?: string } ).title ?? ( ui.top as { options?: { title?: string } } ).options?.title ?? 'screen' : null,
				player: { ...player.position, grounded: player.body.grounded, state: player.controller.state, view: player.view, hp: player.health.current },
				guards: npcs.guards.map( ( g ) => ( { state: ( g.npc.brain.currentState as unknown as { name: string } | null )?.name, x: g.npc.position.x, z: g.npc.position.z, seesPlayer: g.npc.canSeeTarget } ) ),
				critters: npcs.critters.map( ( c ) => ( c.brain.currentState as unknown as { name: string } | null )?.name ),
				crystals: inventory.count( 'crystal' ),
				availableCrystals: world.crystals.filter( ( c ) => c.available ).length,
				focus: interaction.focused ? interaction.promptText() : null,
				hour: dayNight.hour,
				particles: particles.particleCount,
				bodies: physics.bodyCount,
				fps: perf.stats.fps,
				drawCalls: perf.stats.drawCalls,
				online: net ? net.client.state.players.size : 0
			} )
		}
	} );
	document.body.dataset.ready = 'true';

}

/** Simple read-only screen listing the current bindings for every device. */
class ControlsScreen extends Screen {

	constructor( private input: InputSystem[ 'input' ] ) {

		super();

	}

	build(): HTMLElement {

		const rows: [ string, string ][] = [
			[ 'Move', 'WASD / Left stick / Touch joystick' ], [ 'Look', 'Mouse / Right stick / Drag right side' ],
			[ 'Jump', this.input.labelFor( 'jump' ) ], [ 'Sprint', this.input.labelFor( 'sprint' ) ], [ 'Crouch', this.input.labelFor( 'crouch' ) ],
			[ 'Interact', this.input.labelFor( 'interact' ) ], [ 'Punch', this.input.labelFor( 'attack' ) ], [ 'Wave', this.input.labelFor( 'emote' ) ],
			[ 'Switch camera', this.input.labelFor( 'toggleCamera' ) ], [ 'Inventory', this.input.labelFor( 'inventory' ) ], [ 'Use hotbar', '1 – 4' ],
			[ 'Pause', this.input.labelFor( 'pause' ) ], [ 'Quick save / load', 'F5 / F9' ], [ 'Skip 3 hours', 'N' ],
			[ 'Perf overlay · Physics debug · Navmesh', 'F3 · F4 · G' ]
		];
		return h( 'div', { class: 'gtk-panel' },
			h( 'h1', { class: 'gtk-title' }, 'Controls' ),
			...rows.map( ( [ a, b ] ) => h( 'div', { class: 'gtk-row' }, h( 'span', null, a ), h( 'span', { class: 'gtk-hint' }, b ) ) ),
			h( 'button', { class: 'gtk-btn', 'data-nav': '', onclick: () => this.ui.pop() }, 'Back' )
		);

	}

}

const pct = ( v: number ) => `${Math.round( v * 100 )}%`;
/**
 * The robot is bundled as a lazily loaded base64 chunk instead of a separate .glb file, so the
 * demo also runs on static hosts that only serve web file types (e.g. Claude artifacts).
 */
const loadRobot = async ( assets: AssetManager ) => assets.parseGLTF( ( await import( './assets/RobotExpressive.glb?inline' ) ).default );
const nextFrame = () => new Promise<void>( ( r ) => requestAnimationFrame( () => r() ) );

main().catch( ( e ) => {

	console.error( e );
	const el = document.getElementById( 'boot-error' )!;
	el.style.display = 'grid';
	el.textContent = `Failed to start: ${e instanceof Error ? e.message : String( e )}. WebGL 2 and WebAssembly are required.`;

} );

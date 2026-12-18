/**
 * Midnight Drive — open-world night driving game built on the game toolkit.
 *
 * Wiring only: the world (world/), vehicles (vehicles/), traffic + racers (traffic/), game
 * modes / economy / audio / fx (game/) and menus (ui/) live in their own modules.
 * `window.__md` exposes internals for automated browser tests.
 */
import { BackSide, CircleGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PointLight, SpotLight, TorusGeometry, Vector3 } from 'three';
import { Game, type System } from '@gtk/core';
import { DEFAULT_BINDINGS, InputSystem } from '@gtk/input';
import { PhysicsWorld } from '@gtk/physics';
import { CameraDirector } from '@gtk/camera';
import { LIGHTING_PRESETS, LightingRig, type ShadowQuality } from '@gtk/lighting';
import { ParticleSystem, PostProcessing, ShaderClock } from '@gtk/effects';
import { AudioManager } from '@gtk/audio';
import { MemoryBackend, SaveManager, createDefaultBackend } from '@gtk/save';
import { PerformanceMonitor, QUALITY_PRESETS, detectQuality, type QualityLevel } from '@gtk/perf';
import { LoadingScreen, Settings, SettingsScreen, UIManager, ConfirmDialog, type MinimapMarker } from '@gtk/ui';
import { buildCity } from './world/city.ts';
import { createNightEnvironment } from './world/materials.ts';
import { SPAWN, gridLanes, ringLanes, sampleLane, onRoad } from './world/layout.ts';
import { TrafficSystem, type TrafficObstacle } from './traffic/TrafficSystem.ts';
import { carById } from './vehicles/specs.ts';
import { CarModel, groundOffset } from './vehicles/carModel.ts';
import { DriveCar, type CarDeps } from './game/car.ts';
import { ChaseCamera, CockpitCamera, OrbitShowcase } from './game/cameras.ts';
import { SkidMarks } from './game/fx.ts';
import { CarAudio, sfxDefinitions } from './game/audio.ts';
import { Career } from './game/profile.ts';
import { DriftChallenge, EventBeacons, FreeRoam, RouteEvent, eventSpots, type EventResult, type EventSpot, type GameMode, type ModeContext } from './game/modes.ts';
import { DriveHUD } from './ui/hud.ts';
import { ControlsScreen, EventIntro, EventsScreen, GarageScreen, MainMenu, PauseScreen, ResultsScreen, THEME, type MenuAPI } from './ui/screens.ts';

const params = new URLSearchParams( location.search );
const isTouch = params.has( 'touch' ) || ( typeof matchMedia !== 'undefined' && matchMedia( '(pointer: coarse)' ).matches ) || 'ontouchstart' in window;

const settings = new Settings( params.has( 'fresh' ) || params.has( 'test' ) ? null : 'midnight-drive:settings', {
	// phones: the detector can't see the GPU; recent iPhones / Androids handle 'medium' (bloom, low shadows) well
	quality: ( detectQuality() === 'low' && /iPhone|iPad|Android/i.test( navigator.userAgent ) ? 'medium' : detectQuality() ) as string,
	bloom: true,
	wet: true,
	traffic: 1,
	fov: 66,
	shake: 1,
	units: 'kmh',
	camera: 'chase',
	master: 0.85,
	music: 0.45,
	sfx: 0.9,
	engine: 0.9,
	showFps: false
} );

const TIPS = [
	'Hold Space (or the ⟲ pedal) to throw the car into a drift. Chain drifts in free roam to earn cash.',
	'Near misses with traffic pay out — the closer, the more. Crashing breaks your drift chain.',
	'Shift / B / NITRO fires the nitro. It refills slowly while you drive and faster while drifting.',
	'Glowing beacons around the city start races, time trials and drift challenges.',
	'Spend your winnings in the Garage on new cars, engine and tire upgrades, paint and underglow.',
	'C switches between the chase camera and the cockpit view.'
];

const nextFrame = () => new Promise( ( r ) => requestAnimationFrame( () => r( null ) ) );
const _v = new Vector3();

async function main(): Promise<void> {

	if ( params.get( 'quality' ) && params.get( 'quality' )! in QUALITY_PRESETS ) settings.set( 'quality', params.get( 'quality' )! );
	const quality = ( settings.get( 'quality' ) in QUALITY_PRESETS ? settings.get( 'quality' ) : 'medium' ) as QualityLevel;
	const preset = QUALITY_PRESETS[ quality ];
	const game = new Game( {
		container: document.getElementById( 'app' )!, antialias: preset.antialias, maxPixelRatio: Math.min( preset.maxPixelRatio, 2 ),
		far: 1900, fov: settings.get( 'fov' ), preserveDrawingBuffer: params.has( 'test' ), toneMappingExposure: 1.1
	} );
	game.scene.background = new Color( 0x05060c );

	// ------------------------------------------------------------ input
	const inputSystem = await game.addSystem( new InputSystem( {
		touch: {
			force: params.has( 'touch' ),
			joystickRadius: 64,
			buttons: [
				{ id: 'gas', label: 'GAS', right: 22, bottom: 30, size: 96 },
				{ id: 'brake', label: 'BRAKE', right: 132, bottom: 22, size: 78 },
				{ id: 'hb', label: '⟲', right: 40, bottom: 142, size: 66 },
				{ id: 'nitro', label: 'N₂O', right: 126, bottom: 120, size: 62 },
				{ id: 'reset', label: '↺', right: 200, bottom: 34, size: 46 }
			]
		}
	} ) );
	const input = inputSystem.input;
	input.requestPointerLock = () => { /* driving game: no pointer lock */ };
	const ui0 = DEFAULT_BINDINGS.actions;
	input.setBindings( {
		actions: {
			throttle: [ 'Key:KeyW', 'Key:ArrowUp', 'Touch:gas' ], // analog triggers are read in padTriggers()
			brake: [ 'Key:KeyS', 'Key:ArrowDown', 'Touch:brake' ],
			handbrake: [ 'Key:Space', 'Pad:0', 'Touch:hb' ],
			nitro: [ 'Key:ShiftLeft', 'Key:ShiftRight', 'Key:KeyN', 'Pad:1', 'Touch:nitro' ],
			camera: [ 'Key:KeyC', 'Key:KeyV', 'Pad:3' ],
			lookBack: [ 'Key:KeyQ', 'Pad:4' ],
			horn: [ 'Key:KeyH', 'Pad:10' ],
			reset: [ 'Key:KeyR', 'Pad:8', 'Touch:reset' ],
			interact: [ 'Key:KeyE', 'Key:Enter', 'Pad:2' ],
			pause: [ 'Key:Escape', 'Key:KeyP', 'Pad:9' ],
			uiUp: ui0.uiUp, uiDown: ui0.uiDown, uiLeft: ui0.uiLeft, uiRight: ui0.uiRight, uiConfirm: ui0.uiConfirm, uiBack: ui0.uiBack
		},
		axes: {
			steer: { positive: [ 'Key:KeyD', 'Key:ArrowRight' ], negative: [ 'Key:KeyA', 'Key:ArrowLeft' ], pad: 'PadAxis:0', touch: 'TouchAxis:moveX' }
		}
	} );

	const ui = await game.addSystem( new UIManager( { input, theme: THEME } ) );
	ui.hud.hide();
	const loading = new LoadingScreen( 'Midnight Drive', TIPS );
	ui.push( loading );
	game.start();
	loading.setProgress( 0.05, 'Starting physics…' );

	// ------------------------------------------------------------ core systems
	const physics = await game.addSystem( await PhysicsWorld.create() );
	const particles = await game.addSystem( new ParticleSystem() );
	await game.addSystem( new ShaderClock() );
	const director = await game.addSystem( new CameraDirector() );
	const night = { ...LIGHTING_PRESETS.night, sunColor: 0x9fb4ff, sunIntensity: 0.32, sunElevation: 52, sunAzimuth: 210, skyColor: 0x26305a, groundColor: 0x0c0a14, hemiIntensity: 0.55, fogColor: 0x0d0f20, fogDensity: 0.0032, exposure: 1.15, envIntensity: 0.55 };
	const rig = await game.addSystem( new LightingRig( { preset: night, shadows: preset.shadows as ShadowQuality, shadowRadius: 55, sky: false, environment: false } ) );
	game.scene.environment = createNightEnvironment( game.renderer );
	game.scene.environmentIntensity = night.envIntensity;
	const audio = await game.addSystem( new AudioManager() );
	const perf = await game.addSystem( new PerformanceMonitor( { overlay: settings.get( 'showFps' ), adaptiveResolution: params.has( 'test' ) ? false : { targetFps: 50, minScale: 0.55 } } ) );
	const post = await game.addSystem( new PostProcessing( { bloom: { strength: 0.6, radius: 0.45, threshold: 1.0 }, vignette: true } ) );

	loading.setProgress( 0.25, 'Building the city…' );
	await nextFrame();
	const city = buildCity( physics, { quality } );
	game.scene.add( city.group );
	const spots = eventSpots( city.layout );
	const beacons = new EventBeacons( game.scene, spots );

	loading.setProgress( 0.55, 'Spawning traffic…' );
	await nextFrame();
	const trafficCounts = { low: [ 22, 8 ], medium: [ 30, 10 ], high: [ 38, 12 ], ultra: [ 46, 14 ] }[ quality ];
	const traffic = await game.addSystem( new TrafficSystem( { scene: game.scene, physics, gridCount: trafficCounts[ 0 ], ringCount: trafficCounts[ 1 ], shadows: quality === 'high' || quality === 'ultra' } ) );

	loading.setProgress( 0.7, 'Synthesizing engines…' );
	await nextFrame();
	await audio.loadAll( sfxDefinitions() ).catch( ( e ) => console.warn( '[md] audio failed', e ) );
	const carAudio = new CarAudio();

	// ------------------------------------------------------------ career / save
	const career = new Career();
	const saves = new SaveManager( { gameId: 'midnight-drive', version: 1, backend: params.has( 'test' ) ? new MemoryBackend() : createDefaultBackend() } );
	saves.register( 'career', career );
	try {

		await saves.load( 'career' );

	} catch { /* first run */ }

	let saveTimer: ReturnType<typeof setTimeout> | null = null;
	const saveSoon = () => {

		if ( saveTimer ) clearTimeout( saveTimer );
		saveTimer = setTimeout( () => {

			saveTimer = null;
			if ( player ) career.setDamage( player.vehicle.spec.id, player.vehicle.damage );
			saves.save( 'career' ).catch( ( e ) => console.warn( '[md] save failed', e ) );

		}, 600 );

	};

	career.events.on( 'changed', saveSoon );
	addEventListener( 'pagehide', () => {

		if ( player ) career.setDamage( player.vehicle.spec.id, player.vehicle.damage );
		saves.save( 'career' );

	} );

	// ------------------------------------------------------------ player car + cameras
	const skids = new SkidMarks( game.scene, quality === 'low' ? 700 : 1600 );
	const detail = quality === 'low' ? 0.4 : quality === 'medium' ? 0.7 : 1;
	let shakeScale = settings.get( 'shake' );
	const deps: CarDeps = {
		scene: game.scene, physics, particles, skids, detail,
		sound: ( id, volume, at ) => audio.play( id, { volume, position: at, rateJitter: 0.08 } ),
		shake: ( amt ) => director.shake.add( amt * shakeScale )
	};
	const hud = new DriveHUD( document.body, isTouch );
	hud.setMoney( career.money );
	career.events.on( 'money', ( { money } ) => hud.setMoney( money ) );

	const chase = new ChaseCamera( physics, director.shake );
	const cockpit = new CockpitCamera( director.shake );
	const showcase = new OrbitShowcase();
	director.add( chase ).add( cockpit ).add( showcase );
	chase.baseFov = settings.get( 'fov' );
	cockpit.baseFov = settings.get( 'fov' ) + 8;

	let player!: DriveCar;
	const spawnPlayer = ( pos: Vector3, heading: number ) => {

		if ( player ) {

			career.setDamage( player.vehicle.spec.id, player.vehicle.damage );
			player.dispose();

		}

		const id = career.data.selected;
		const spec = carById( id );
		player = new DriveCar( deps, spec, career.look( id ), career.upgrades( id ), pos, heading, true, career.damage( id ) );
		chase.target = cockpit.target = { vehicle: player.vehicle, model: player.model };
		rig.followTarget = player.vehicle.object;
		carAudio.setVehicle( player.vehicle );
		player.vehicle.events.on( 'impact', ( { strength } ) => {

			if ( strength > 7 ) {

				career.data.stats.crashes ++;
				input.rumble( 120 + strength * 10, Math.min( 1, strength / 20 ), 0.5 );

			}

		} );

	};

	spawnPlayer( new Vector3( SPAWN.x, 0.8, SPAWN.z ), SPAWN.heading );
	player.vehicle.inputEnabled = false;
	chase.snap();

	// road points for "reset car"
	const roadPoints: { p: Vector3; h: number }[] = [];
	{

		const t = new Vector3();
		for ( const lane of [ ...gridLanes(), ...ringLanes() ] ) for ( let s = 4; s < lane.length - 4; s += 12 ) {

			const p = sampleLane( lane, s, new Vector3(), t );
			roadPoints.push( { p, h: Math.atan2( t.x, t.z ) } );

		}

	}

	const nearestRoad = ( p: Vector3 ) => {

		let best = roadPoints[ 0 ], bd = Infinity;
		for ( const r of roadPoints ) {

			const d = r.p.distanceToSquared( p );
			if ( d < bd ) {

				bd = d;
				best = r;

			}

		}

		return best;

	};

	const teleportPlayer = ( pos: Vector3, heading: number ) => {

		player.vehicle.reset( _v.copy( pos ).setY( Math.max( pos.y, 0.6 ) ), heading );
		traffic.focus.copy( pos );
		traffic.respawnAll();
		skids.clear();
		chase.snap();

	};

	// ------------------------------------------------------------ modes
	let mode: GameMode;
	let lastSpot: EventSpot | null = null;
	const ctx: ModeContext = {
		scene: game.scene, deps, hud, traffic, career,
		player: () => player,
		teleportPlayer,
		sound: ( id, volume = 1 ) => audio.play( id, { volume } ),
		finish: ( r ) => showResults( r ),
		award: ( amount, reason ) => {

			if ( amount <= 0 ) return;
			career.earn( amount, reason );
			hud.popup( `${reason}  +$${amount.toLocaleString( 'en-US' )}` );
			audio.play( 'cash', { volume: 0.45 } );

		},
		carAudioRacer: ( car ) => car ? carAudio.addRacer( car.vehicle ) : carAudio.clearRacers(),
		units: () => settings.get( 'units' ) as 'kmh' | 'mph'
	};
	mode = new FreeRoam( ctx );
	const setMode = ( m: GameMode ) => {

		mode.end();
		mode = m;
		beacons.visible = m.kind === 'free';
		hud.showPrompt( null );

	};

	// ------------------------------------------------------------ garage showroom (below the city, out of sight)
	const SHOW_Y = - 300;
	const showroom = new Group();
	showroom.position.set( 0, SHOW_Y, 0 );
	showroom.visible = false;
	{

		const floor = new Mesh( new CircleGeometry( 9, 64 ).rotateX( - Math.PI / 2 ), new MeshStandardMaterial( { color: 0x111018, roughness: 0.22, metalness: 0.6 } ) );
		const ring = new Mesh( new TorusGeometry( 6.2, 0.06, 8, 96 ).rotateX( Math.PI / 2 ), new MeshBasicMaterial( { color: new Color( 0xff2d95 ).multiplyScalar( 1.6 ) } ) );
		ring.position.y = 0.03;
		const ring2 = new Mesh( new TorusGeometry( 6.6, 0.03, 8, 96 ).rotateX( Math.PI / 2 ), new MeshBasicMaterial( { color: new Color( 0x2ee6ff ).multiplyScalar( 1.3 ) } ) );
		ring2.position.y = 0.03;
		const back = new Mesh( new CylinderGeometry( 22, 22, 18, 48, 1, true ), new MeshBasicMaterial( { color: 0x07060f, side: BackSide, fog: false } ) );
		back.position.y = 7;
		const key = new SpotLight( 0xffffff, 0, 30, 0.6, 0.6, 1.2 );
		key.position.set( 4, 9, 5 );
		key.target.position.set( 0, 0, 0 );
		const fill1 = new PointLight( 0xff2d95, 0, 18, 1.6 );
		fill1.position.set( - 6, 2.5, - 3 );
		const fill2 = new PointLight( 0x2ee6ff, 0, 18, 1.6 );
		fill2.position.set( 6, 2.5, - 4 );
		showroom.add( floor, ring, ring2, back, key, key.target, fill1, fill2 );
		showroom.userData.lights = [ key, fill1, fill2 ];

	}

	game.scene.add( showroom );
	let previewModel: CarModel | null = null;
	let previewFake: unknown = null;
	const previewVehicle = ( id: string ) => {

		const spec = carById( id );
		return {
			wheelLocalPosition: ( i: number, out: Vector3 ) => out.set( ( i % 2 ? - 1 : 1 ) * spec.body.track / 2, - 0.3 * spec.suspension.rest, ( i < 2 ? 1 : - 1 ) * spec.body.wheelbase / 2 ),
			steerAngle: 0.28, wheelSpin: () => 0, controls: { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false }, gear: 1, inputEnabled: true, damage: 0,
			nitroActive: false, speed: 0, drifting: false, rpm: 900
		};

	};

	const showPreview = ( id: string ) => {

		previewModel?.dispose();
		previewModel?.root.removeFromParent();
		const spec = carById( id );
		const owned = career.owns( id );
		const look = owned ? career.look( id ) : { paint: spec.defaultPaint, rimStyle: 0, rimColor: 0x2a2c31, glow: 0 };
		previewModel = new CarModel( spec, { paint: look.paint, rim: look.rimStyle, glow: look.glow } );
		previewModel.setRims( look.rimStyle, look.rimColor );
		previewModel.root.position.y = - groundOffset( spec );
		previewModel.root.rotation.y = 0.5;
		showroom.add( previewModel.root );
		previewFake = previewVehicle( id );

	};

	const setShowroom = ( on: boolean ) => {

		showroom.visible = on;
		for ( const l of showroom.userData.lights as ( PointLight | SpotLight )[] ) l.intensity = on ? ( l instanceof SpotLight ? 110 : 22 ) : 0;
		if ( ! on && previewModel ) {

			previewModel.dispose();
			previewModel.root.removeFromParent();
			previewModel = null;

		}

	};

	// ------------------------------------------------------------ flow: menu ↔ driving
	let driving = false;
	let started = false;
	const driveCamera = () => director.setMode( settings.get( 'camera' ) === 'cockpit' ? 'cockpit' : 'chase', 1.1 );
	const enterDrive = () => {

		driving = true;
		hud.visible = true;
		setShowroom( false );
		player.vehicle.inputEnabled = true;
		if ( ! started ) {

			started = true;
			if ( ! career.data.tutorialSeen ) {

				career.data.tutorialSeen = true;
				ui.toast( isTouch ? 'Drag left side to steer · GAS / BRAKE on the right · ⟲ handbrake drift' : 'WASD / arrows drive · Space handbrake · Shift nitro · C camera · R reset', 'info' );
				saveSoon();

			}

		}

		driveCamera();
		audio.playMusic?.( 'music', 2 );

	};

	const menuBackdrop = () => {

		driving = false;
		hud.visible = false;
		player.vehicle.inputEnabled = false;
		showcase.center.copy( player.vehicle.position ).setY( player.vehicle.position.y + 0.6 );
		showcase.radius = 7.5;
		showcase.height = 1.8;
		showcase.speed = 0.1;
		showcase.fov = 45;
		showcase.shift = innerWidth > innerHeight ? 1.6 : 0;
		showcase.lift = innerWidth > innerHeight ? 0 : - 0.6;
		director.setMode( 'showcase', 1.2 );

	};

	const showMainMenu = () => {

		menuBackdrop();
		ui.clear();
		ui.push( new MainMenu( api ) );

	};

	const startEvent = ( spot: EventSpot ) => {

		ui.clear();
		lastSpot = spot;
		setMode( spot.kind === 'drift' ? new DriftChallenge( ctx, spot ) : new RouteEvent( ctx, spot ) );
		enterDrive();

	};

	const showResults = ( r: EventResult ) => {

		if ( r.reward > 0 ) career.earn( r.reward, r.spot.name );
		saveSoon();
		if ( mode.spot !== r.spot ) return; // quit / restarted during the finish banner
		ui.clear();
		ui.push( new ResultsScreen( r, () => startEvent( r.spot ), () => {

			setMode( new FreeRoam( ctx ) );
			enterDrive();

		} ) );

	};

	const resetCar = () => {

		const rp = mode.resetPoint();
		if ( rp ) teleportPlayer( rp.pos, rp.heading );
		else {

			const r = nearestRoad( player.vehicle.position );
			player.vehicle.reset( _v.copy( r.p ).setY( 0.7 ), r.h );
			chase.snap();

		}

	};

	let garageFrom: 'menu' | 'drive' = 'menu';
	const settingsScreen = () => new SettingsScreen( settings, [
		{ type: 'header', label: 'Graphics' },
		{ type: 'select', key: 'quality', label: 'Quality', options: [ 'low', 'medium', 'high', 'ultra' ].map( ( v ) => ( { value: v, label: v[ 0 ].toUpperCase() + v.slice( 1 ) } ) ) },
		{ type: 'toggle', key: 'bloom', label: 'Neon bloom' },
		{ type: 'toggle', key: 'wet', label: 'Wet roads (reflections)' },
		{ type: 'slider', key: 'traffic', label: 'Traffic density', min: 0.2, max: 1, step: 0.1, format: ( v ) => `${Math.round( v * 100 )}%` },
		{ type: 'slider', key: 'fov', label: 'Field of view', min: 55, max: 90, step: 1, format: ( v ) => `${v}°` },
		{ type: 'slider', key: 'shake', label: 'Camera shake', min: 0, max: 1.5, step: 0.1, format: ( v ) => `${Math.round( v * 100 )}%` },
		{ type: 'toggle', key: 'showFps', label: 'Show FPS' },
		{ type: 'header', label: 'Audio' },
		{ type: 'slider', key: 'master', label: 'Master', min: 0, max: 1, step: 0.05, format: pct },
		{ type: 'slider', key: 'engine', label: 'Engine', min: 0, max: 1, step: 0.05, format: pct },
		{ type: 'slider', key: 'sfx', label: 'Effects', min: 0, max: 1, step: 0.05, format: pct },
		{ type: 'slider', key: 'music', label: 'Music', min: 0, max: 1, step: 0.05, format: pct },
		{ type: 'header', label: 'Gameplay' },
		{ type: 'select', key: 'units', label: 'Speed units', options: [ { value: 'kmh', label: 'km/h' }, { value: 'mph', label: 'mph' } ] },
		{ type: 'select', key: 'camera', label: 'Default camera', options: [ { value: 'chase', label: 'Chase' }, { value: 'cockpit', label: 'Cockpit' } ] }
	] );

	const api: MenuAPI = {
		career, spots,
		play: () => {

			ui.clear();
			enterDrive();

		},
		openEvents: () => ui.push( new EventsScreen( api ) ),
		openGarage: () => {

			garageFrom = driving ? 'drive' : 'menu';
			ui.clear();
			driving = false;
			hud.visible = false;
			player.vehicle.inputEnabled = false;
			setShowroom( true );
			showcase.center.set( 0, SHOW_Y + 0.7, 0 );
			const portrait = innerWidth < innerHeight;
			showcase.radius = portrait ? 10.5 : 7.4;
			showcase.shift = portrait ? 0 : Math.min( 2.2, Math.max( 0, ( 440 / innerWidth - 0.15 ) * 6 ) );
			showcase.height = portrait ? 2.4 : 1.6;
			showcase.lift = portrait ? - 2.2 : 0;
			showcase.speed = 0.16;
			showcase.fov = 42;
			director.setMode( 'showcase', 0 );
			ui.push( new GarageScreen( api ) );

		},
		openSettings: () => ui.push( settingsScreen() ),
		openControls: () => ui.push( new ControlsScreen() ),
		startEvent,
		sound: ( id ) => audio.play( id, { volume: 0.5 } ),
		preview: ( id ) => {

			showPreview( id );

		},
		garageClosed: () => {

			// rebuild the player's car with the new selection / look / upgrades
			const pos = player.vehicle.position.clone(), heading = player.vehicle.heading;
			spawnPlayer( pos.setY( pos.y + 0.3 ), heading );
			setShowroom( false );
			saveSoon();
			if ( garageFrom === 'drive' ) {

				ui.clear();
				enterDrive();
				chase.snap();

			} else showMainMenu();

		},
		resetCar,
		quitEvent: () => {

			setMode( new FreeRoam( ctx ) );
			enterDrive();

		},
		restartEvent: () => {

			if ( lastSpot ) startEvent( lastSpot );

		},
		toMainMenu: () => {

			if ( mode.kind !== 'free' ) setMode( new FreeRoam( ctx ) );
			saveSoon();
			showMainMenu();

		},
		inEvent: () => mode.kind !== 'free',
		resetProgress: async () => {

			if ( await ConfirmDialog.ask( ui, 'Reset progress?', 'All cars, upgrades and cash will be lost.', { confirm: 'Reset', danger: true } ) ) {

				career.load( new Career().save() );
				spawnPlayer( player.vehicle.position.clone(), player.vehicle.heading );
				saveSoon();

			}

		},
		units: () => settings.get( 'units' ) as 'kmh' | 'mph'
	};

	// touch HUD buttons
	hud.pauseButton.addEventListener( 'click', () => {

		if ( driving && ! ui.top ) ui.push( new PauseScreen( api ) );

	} );
	hud.cameraButton.addEventListener( 'click', () => toggleCamera() );
	const toggleCamera = () => {

		if ( ! driving ) return;
		const next = director.active?.name === 'cockpit' ? 'chase' : 'cockpit';
		director.setMode( next, 0.45 );
		settings.set( 'camera', next );
		audio.play( 'click', { volume: 0.4 } );

	};

	// ------------------------------------------------------------ settings application
	const applyQuality = ( q: QualityLevel ) => {

		const p = QUALITY_PRESETS[ q ];
		rig.setShadowQuality( p.shadows as ShadowQuality );
		particles.density = p.particleDensity;
		post.setEnabled( q !== 'low' );
		if ( post.bloom ) post.bloom.enabled = settings.get( 'bloom' );
		city.setDetail( q === 'low' ? 0 : 1 );

	};

	applyQuality( quality );
	settings.bind( 'quality', ( v ) => applyQuality( v as QualityLevel ) );
	settings.bind( 'bloom', ( v ) => {

		if ( post.bloom ) post.bloom.enabled = v;

	} );
	city.setWet( settings.get( 'wet' ) ? 1 : 0 );
	settings.bind( 'wet', ( v ) => city.setWet( v ? 1 : 0 ) );
	traffic.density = settings.get( 'traffic' );
	traffic.setActiveCount();
	settings.bind( 'traffic', ( v ) => {

		traffic.density = v;
		traffic.setActiveCount();

	} );
	settings.bind( 'fov', ( v ) => {

		chase.baseFov = v;
		cockpit.baseFov = v + 8;

	} );
	settings.bind( 'shake', ( v ) => shakeScale = v );
	settings.bind( 'showFps', ( v ) => perf.visible = v );
	const applyAudio = () => {

		audio.setBusVolume( 'master', settings.get( 'master' ) );
		audio.setBusVolume( 'music', settings.get( 'music' ) );
		audio.setBusVolume( 'sfx', settings.get( 'sfx' ) );
		audio.setBusVolume( 'ui', settings.get( 'sfx' ) );
		carAudio.volume = settings.get( 'engine' ) * settings.get( 'master' );

	};

	applyAudio();
	for ( const k of [ 'master', 'music', 'sfx', 'engine' ] as const ) settings.bind( k, applyAudio );

	traffic.onHonk = ( at ) => audio.play( Math.random() < 0.5 ? 'horn' : 'hornLow', { position: at, volume: 0.55, rateJitter: 0.1 } );
	traffic.onWreck = ( car, s ) => audio.play( 'crash', { position: car.pos, volume: Math.min( 1, s / 15 ) } );

	// ------------------------------------------------------------ per-frame driving
	const obstacles: TrafficObstacle[] = [];
	const obstacleFor = new Map<DriveCar, TrafficObstacle>();
	let steerSmooth = 0;
	let flipTimer = 0, waterTimer = 0;
	let gameTime = 0;

	const padTriggers = () => {

		if ( ! navigator.getGamepads ) return null;
		for ( const p of navigator.getGamepads() ) if ( p && p.connected ) return { rt: p.buttons[ 7 ]?.value ?? 0, lt: p.buttons[ 6 ]?.value ?? 0 };
		return null;

	};

	const fixed: System = {
		name: 'drive-fixed', priority: 10,
		fixedUpdate( dt ) {

			// obstacles for traffic (player + racers)
			const cars = [ player, ...mode.cars() ];
			obstacles.length = 0;
			for ( const c of cars ) {

				let o = obstacleFor.get( c );
				if ( ! o ) {

					o = { position: c.vehicle.position, velocity: new Vector3(), length: c.vehicle.spec.body.length, entry: c.vehicle.entry };
					obstacleFor.set( c, o );

				}

				o.position = c.vehicle.position;
				const lv = c.vehicle.entry.body.linvel();
				o.velocity.set( lv.x, lv.y, lv.z );
				obstacles.push( o );

			}

			for ( const c of obstacleFor.keys() ) if ( ! cars.includes( c ) ) obstacleFor.delete( c );
			traffic.obstacles.length = 0;
			traffic.obstacles.push( ...obstacles );
			traffic.focus.copy( player.vehicle.position );

			mode.fixedUpdate( dt );
			for ( const c of cars ) c.vehicle.fixedUpdate( dt );

		}
	};
	await game.addSystem( fixed );

	const frame: System = {
		name: 'drive', priority: 700,
		update( dt ) {

			gameTime += dt;
			const v = player.vehicle;
			const active = driving && ! ui.top;
			const touch = inputSystem.touch;
			if ( touch && touch.isVisible !== active && ( isTouch || params.has( 'touch' ) ) ) active ? touch.show() : touch.hide();

			// ---- controls
			if ( active ) {

				const pad = padTriggers();
				const throttle = Math.max( input.isDown( 'throttle' ) ? 1 : 0, pad?.rt ?? 0 );
				const brake = Math.max( input.isDown( 'brake' ) ? 1 : 0, pad?.lt ?? 0 );
				const raw = input.getAxis( 'steer' );
				const digital = input.lastDevice === 'keyboard';
				// keyboard: ramp in, faster return to centre; analog: light smoothing
				const rate = digital ? ( Math.abs( raw ) < Math.abs( steerSmooth ) || Math.sign( raw ) !== Math.sign( steerSmooth ) ? 9 : 4.2 ) : 14;
				steerSmooth += ( raw - steerSmooth ) * Math.min( 1, rate * dt );
				let steer = steerSmooth;
				if ( ! digital ) steer = Math.sign( steer ) * Math.pow( Math.abs( steer ), 1.35 );
				Object.assign( v.controls, { throttle, brake, steer, handbrake: input.isDown( 'handbrake' ), nitro: input.isDown( 'nitro' ) } );

				if ( input.wasPressed( 'camera' ) ) toggleCamera();
				chase.lookBack = cockpit.lookBack = input.isDown( 'lookBack' );
				if ( input.wasPressed( 'horn' ) ) audio.play( 'horn', { volume: 0.7 } );
				if ( input.wasPressed( 'reset' ) ) resetCar();
				if ( input.wasPressed( 'pause' ) ) ui.push( new PauseScreen( api ) );

			} else Object.assign( v.controls, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false } );

			// ---- event beacons (free roam)
			if ( driving && mode.kind === 'free' ) {

				const spot = beacons.nearest( v.position, 9 );
				if ( spot && Math.abs( v.speed ) < 9 ) {

					hud.showPrompt( `<b>${isTouch ? 'TAP' : input.labelFor( 'interact' )}</b> ${spot.name}`, () => ui.push( new EventIntro( api, spot ) ) );
					if ( active && input.wasPressed( 'interact' ) ) ui.push( new EventIntro( api, spot ) );

				} else hud.showPrompt( null );

			}

			beacons.animate( gameTime );

			// ---- recovery: flipped / in the river / out of the world
			if ( dt > 0 && driving ) {

				flipTimer = v.flipped && Math.abs( v.speed ) < 3 ? flipTimer + dt : 0;
				if ( flipTimer > 2.2 ) {

					flipTimer = 0;
					resetCar();

				}

				waterTimer = v.position.y < city.waterY - 0.3 ? waterTimer + dt : 0;
				if ( waterTimer > 1.4 || v.position.y < - 40 ) {

					waterTimer = 0;
					ui.toast( 'Splash! Car recovered', 'info' );
					resetCar();

				}

				career.data.stats.distanceKm += Math.abs( v.speed ) * dt / 1000;
				career.data.stats.topSpeed = Math.max( career.data.stats.topSpeed, v.kmh );

			}

			mode.update( dt, gameTime );

			// ---- visuals
			const camQ = game.camera.quaternion;
			player.update( dt, camQ, gameTime );
			for ( const c of mode.cars() ) c.update( dt, camQ, gameTime );
			if ( previewModel ) previewModel.update( previewFake as never, camQ, gameTime );
			city.update( gameTime, game.camera.position );

			// ---- HUD
			if ( driving ) {

				hud.drawGauge( v, settings.get( 'units' ) !== 'mph' );
				hud.setDamage( v.damage );
				const markers: MinimapMarker[] = [];
				if ( mode.kind === 'free' ) for ( const s of spots ) markers.push( { x: s.pos.x, z: s.pos.z, color: s.kind === 'race' ? '#ff2d95' : s.kind === 'trial' ? '#2ee6ff' : '#ffd23b', size: 6 } );
				for ( const c of traffic.cars ) if ( c.active && c.pos.distanceToSquared( v.position ) < 230 * 230 ) markers.push( { x: c.pos.x, z: c.pos.z, color: 'rgba(255,255,255,.55)', size: 2.5 } );
				markers.push( ...mode.markers() );
				markers.push( { x: v.position.x, z: v.position.z, color: '#7dffb0', size: 7, yaw: v.heading + Math.PI } );
				const route = mode instanceof RouteEvent ? mode : null;
				hud.drawMinimap( v.position, v.heading + Math.PI, markers, ( g, toScreen ) => {

					city.drawMap( g, toScreen );
					route?.drawRoute( g, toScreen );

				} );

			}

		},
		lateUpdate( dt ) {

			const listener = game.camera.position;
			carAudio.update( dt, player.vehicle, listener, game.loop.paused || ! driving && ! ui.top );

		}
	};
	await game.addSystem( frame );

	// first touch / click unlocks audio contexts (browser policy)
	const unlock = () => {

		const c = carAudio.ctx;
		if ( c.state !== 'running' ) c.resume().catch( () => { /* retry next gesture */ } );

	};

	addEventListener( 'pointerdown', unlock );
	addEventListener( 'keydown', unlock );

	// ------------------------------------------------------------ go
	loading.setProgress( 1, 'Ready' );
	await nextFrame();
	traffic.focus.copy( player.vehicle.position );
	traffic.respawnAll();
	if ( params.has( 'drive' ) ) {

		ui.clear();
		enterDrive();

	} else showMainMenu();

	( window as unknown as { __md: unknown } ).__md = {
		game, physics, traffic, career, city, director, ui, input, settings, audio, carAudio, spots,
		get player() { return player; },
		get mode() { return mode; },
		startEvent: ( id: string ) => startEvent( spots.find( ( s ) => s.id === id )! ),
		teleport: ( x: number, z: number, h: number, y = 0.8 ) => teleportPlayer( new Vector3( x, y, z ), h ),
		api,
		onRoad,
		state: () => ( {
			fps: perf.stats?.fps, time: game.loop.elapsed, driving, mode: mode.kind, screen: ui.top?.constructor.name ?? null,
			pos: player.vehicle.position.toArray().map( ( n ) => Math.round( n * 10 ) / 10 ), kmh: Math.round( player.vehicle.kmh ), gear: player.vehicle.gear,
			money: career.money, damage: player.vehicle.damage, traffic: traffic.cars.filter( ( c ) => c.active ).length, camera: director.active?.name
		} )
	};

}

function pct( v: number ): string {

	return `${Math.round( v * 100 )}%`;

}

main().catch( ( e ) => {

	console.error( e );
	const el = document.getElementById( 'boot-error' );
	if ( el ) {

		el.style.display = 'grid';
		el.textContent = `Midnight Drive failed to start: ${e instanceof Error ? e.message : String( e )}. WebGL and WebAssembly are required.`;

	}

} );

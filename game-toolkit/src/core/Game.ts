import {
	ACESFilmicToneMapping, Color, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace,
	WebGLRenderer, type Camera, type ToneMapping
} from 'three';
import { EventBus } from './EventBus.ts';
import { GameLoop, type GameLoopOptions } from './GameLoop.ts';

/**
 * A unit of game logic plugged into a {@link Game}. All hooks are optional.
 * Systems run in ascending `priority` order (default 0).
 */
export interface System {
	readonly name?: string;
	priority?: number;
	/** Set to false to skip all update hooks. */
	enabled?: boolean;
	init?( game: Game ): void | Promise<void>;
	fixedUpdate?( dt: number ): void;
	update?( dt: number, alpha: number ): void;
	lateUpdate?( dt: number, alpha: number ): void;
	dispose?(): void;
}

export interface GameEvents {
	resize: { width: number; height: number };
	pause: void;
	resume: void;
	beforeRender: number;
	afterRender: number;
	dispose: void;
}

export interface GameOptions extends GameLoopOptions {
	/** Element the canvas is appended to. Default: document.body. */
	container?: HTMLElement;
	/** Use an existing canvas instead of creating one. */
	canvas?: HTMLCanvasElement;
	antialias?: boolean;
	/** Max device pixel ratio. Default 2. */
	maxPixelRatio?: number;
	shadows?: boolean;
	toneMapping?: ToneMapping;
	toneMappingExposure?: number;
	background?: number | string | null;
	fov?: number;
	near?: number;
	far?: number;
	/** Pause automatically when the tab is hidden. Default true. */
	pauseOnHidden?: boolean;
	/** WebGL context attributes override. */
	powerPreference?: WebGLPowerPreference;
	preserveDrawingBuffer?: boolean;
}

/**
 * Owns the renderer, scene, active camera, game loop and the ordered list of systems.
 *
 * ```ts
 * const game = new Game( { shadows: true } );
 * await game.addSystem( new MySystem() );
 * game.start();
 * ```
 */
export class Game {

	readonly renderer: WebGLRenderer;
	readonly scene = new Scene();
	camera: Camera;
	readonly loop: GameLoop;
	readonly events = new EventBus<GameEvents>();
	readonly container: HTMLElement;

	/** Replace to render through a post-processing composer. */
	renderFn: ( dt: number ) => void;

	private systems: System[] = [];
	private services = new Map<unknown, unknown>();
	private resizeObserver?: ResizeObserver;
	private maxPixelRatio: number;
	private pixelRatioScale = 1;
	private onVisibility = () => {

		if ( document.hidden ) this.pause();

	};

	constructor( options: GameOptions = {} ) {

		this.container = options.container ?? document.body;
		this.maxPixelRatio = options.maxPixelRatio ?? 2;

		this.renderer = new WebGLRenderer( {
			canvas: options.canvas,
			antialias: options.antialias ?? true,
			powerPreference: options.powerPreference ?? 'high-performance',
			preserveDrawingBuffer: options.preserveDrawingBuffer ?? false
		} );
		this.renderer.outputColorSpace = SRGBColorSpace;
		this.renderer.toneMapping = options.toneMapping ?? ACESFilmicToneMapping;
		this.renderer.toneMappingExposure = options.toneMappingExposure ?? 1;
		this.renderer.shadowMap.enabled = options.shadows ?? true;
		// PCFSoftShadowMap was removed in r18x; PCF + light.shadow.radius gives soft edges.
		this.renderer.shadowMap.type = PCFShadowMap;
		if ( ! options.canvas ) this.container.appendChild( this.renderer.domElement );
		this.renderer.domElement.style.display = 'block';
		this.renderer.domElement.style.touchAction = 'none';

		if ( options.background !== null ) this.scene.background = new Color( options.background ?? 0x88aacc );

		this.camera = new PerspectiveCamera( options.fov ?? 70, 1, options.near ?? 0.1, options.far ?? 1000 );

		this.renderFn = () => this.renderer.render( this.scene, this.camera );

		this.loop = new GameLoop( {
			fixedUpdate: ( dt ) => {

				for ( const s of this.systems ) if ( s.enabled !== false ) s.fixedUpdate?.( dt );

			},
			update: ( dt, alpha ) => {

				for ( const s of this.systems ) if ( s.enabled !== false ) s.update?.( dt, alpha );

			},
			lateUpdate: ( dt, alpha ) => {

				for ( const s of this.systems ) if ( s.enabled !== false ) s.lateUpdate?.( dt, alpha );

			},
			render: ( dt ) => {

				this.events.emit( 'beforeRender', dt );
				this.renderFn( dt );
				this.events.emit( 'afterRender', dt );

			}
		}, options );

		this.resize();
		if ( typeof ResizeObserver !== 'undefined' ) {

			this.resizeObserver = new ResizeObserver( () => this.resize() );
			this.resizeObserver.observe( this.container );

		}

		window.addEventListener( 'resize', this.resize );
		if ( options.pauseOnHidden ?? true ) document.addEventListener( 'visibilitychange', this.onVisibility );

	}

	get canvas(): HTMLCanvasElement {

		return this.renderer.domElement;

	}

	/** Register a system. `init` is awaited, so async setup (wasm, assets) completes first. */
	async addSystem<T extends System>( system: T ): Promise<T> {

		await system.init?.( this );
		this.systems.push( system );
		this.systems.sort( ( a, b ) => ( a.priority ?? 0 ) - ( b.priority ?? 0 ) );
		this.services.set( system.constructor, system );
		return system;

	}

	removeSystem( system: System ): void {

		const i = this.systems.indexOf( system );
		if ( i >= 0 ) this.systems.splice( i, 1 );
		if ( this.services.get( system.constructor ) === system ) this.services.delete( system.constructor );
		system.dispose?.();

	}

	/** Look up a system (or any registered service) by its class. */
	get<T>( key: abstract new ( ...args: any[] ) => T ): T | undefined {

		return this.services.get( key ) as T | undefined;

	}

	/** Register an arbitrary service (non-system) under a key, usually its class. */
	provide<T>( key: unknown, value: T ): T {

		this.services.set( key, value );
		return value;

	}

	start(): void {

		this.loop.start();

	}

	stop(): void {

		this.loop.stop();

	}

	pause(): void {

		if ( this.loop.paused ) return;
		this.loop.paused = true;
		this.events.emit( 'pause' );

	}

	resume(): void {

		if ( ! this.loop.paused ) return;
		this.loop.paused = false;
		this.events.emit( 'resume' );

	}

	get paused(): boolean {

		return this.loop.paused;

	}

	/** Scale the internal resolution (adaptive quality). 1 = native (capped by maxPixelRatio). */
	setPixelRatioScale( scale: number ): void {

		this.pixelRatioScale = scale;
		this.resize();

	}

	getPixelRatio(): number {

		return this.renderer.getPixelRatio();

	}

	resize = (): void => {

		const width = this.container === document.body ? window.innerWidth : this.container.clientWidth;
		const height = this.container === document.body ? window.innerHeight : this.container.clientHeight;
		if ( width === 0 || height === 0 ) return;
		this.renderer.setPixelRatio( Math.min( window.devicePixelRatio, this.maxPixelRatio ) * this.pixelRatioScale );
		this.renderer.setSize( width, height, false );
		this.renderer.domElement.style.width = width + 'px';
		this.renderer.domElement.style.height = height + 'px';
		const cam = this.camera as PerspectiveCamera;
		if ( cam.isPerspectiveCamera ) {

			cam.aspect = width / height;
			cam.updateProjectionMatrix();

		}

		this.events.emit( 'resize', { width, height } );

	};

	dispose(): void {

		this.stop();
		for ( const s of [ ...this.systems ].reverse() ) s.dispose?.();
		this.systems = [];
		this.services.clear();
		this.resizeObserver?.disconnect();
		window.removeEventListener( 'resize', this.resize );
		document.removeEventListener( 'visibilitychange', this.onVisibility );
		this.events.emit( 'dispose' );
		this.renderer.dispose();
		this.renderer.domElement.remove();

	}

}

import type { Game, System } from '../core/Game.ts';
import { AdaptiveResolution } from './AdaptiveResolution.ts';

export interface PerfStats {
	fps: number;
	frameMs: number;
	drawCalls: number;
	triangles: number;
	geometries: number;
	textures: number;
	programs: number;
	pixelRatio: number;
	memoryMB: number | null;
}

/**
 * FPS / frame-time / renderer stats with an optional overlay (toggle with `visible`) and
 * optional adaptive resolution. Uses real (unscaled) frame time from the `afterRender` event.
 */
export class PerformanceMonitor implements System {

	readonly name = 'perf';
	priority = 2000;
	readonly stats: PerfStats = { fps: 0, frameMs: 0, drawCalls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0, pixelRatio: 1, memoryMB: null };
	readonly adaptive?: AdaptiveResolution;
	private el: HTMLDivElement | null = null;
	private game!: Game;
	private frames = 0;
	private accum = 0;
	private last = performance.now();
	private _visible: boolean;

	constructor( options: { overlay?: boolean; adaptiveResolution?: boolean | { targetFps?: number; minScale?: number } } = {} ) {

		this._visible = options.overlay ?? false;
		if ( options.adaptiveResolution ) this.adaptive = new AdaptiveResolution( typeof options.adaptiveResolution === 'object' ? options.adaptiveResolution : {} );

	}

	init( game: Game ): void {

		this.game = game;
		game.renderer.info.autoReset = false;
		if ( this.adaptive ) this.adaptive.onChange = ( s ) => game.setPixelRatioScale( s );
		game.events.on( 'beforeRender', () => game.renderer.info.reset() );
		game.events.on( 'afterRender', () => this.onFrame() );
		this.visible = this._visible;

	}

	get visible(): boolean {

		return this._visible;

	}

	set visible( v: boolean ) {

		this._visible = v;
		if ( v && ! this.el ) {

			this.el = document.createElement( 'div' );
			this.el.style.cssText = 'position:fixed;right:8px;top:8px;z-index:50;font:11px/1.4 ui-monospace,monospace;color:#9f9;background:rgba(0,0,0,.6);padding:6px 8px;border-radius:6px;white-space:pre;pointer-events:none';
			document.body.appendChild( this.el );

		}

		if ( this.el ) this.el.style.display = v ? '' : 'none';

	}

	private onFrame(): void {

		const now = performance.now();
		const dt = ( now - this.last ) / 1000;
		this.last = now;
		this.adaptive?.sample( dt );
		this.frames ++;
		this.accum += dt;
		const info = this.game.renderer.info;
		this.stats.drawCalls = info.render.calls;
		this.stats.triangles = info.render.triangles;
		if ( this.accum >= 0.5 ) {

			this.stats.fps = Math.round( this.frames / this.accum );
			this.stats.frameMs = Math.round( ( this.accum / this.frames ) * 10000 ) / 10;
			this.stats.geometries = info.memory.geometries;
			this.stats.textures = info.memory.textures;
			this.stats.programs = info.programs?.length ?? 0;
			this.stats.pixelRatio = Math.round( this.game.getPixelRatio() * 100 ) / 100;
			const mem = ( performance as Performance & { memory?: { usedJSHeapSize: number } } ).memory;
			this.stats.memoryMB = mem ? Math.round( mem.usedJSHeapSize / 1048576 ) : null;
			this.frames = 0;
			this.accum = 0;
			if ( this.el && this._visible ) {

				const s = this.stats;
				this.el.textContent = `${s.fps} fps  ${s.frameMs} ms\ncalls ${s.drawCalls}  tris ${( s.triangles / 1000 ).toFixed( 1 )}k\ngeo ${s.geometries}  tex ${s.textures}  prog ${s.programs}\npx ${s.pixelRatio}${s.memoryMB !== null ? `  heap ${s.memoryMB}MB` : ''}`;

			}

		}

	}

	dispose(): void {

		this.el?.remove();

	}

}

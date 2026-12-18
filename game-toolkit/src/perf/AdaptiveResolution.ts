/**
 * Frame-time driven resolution scaling with hysteresis. Feed it frame times; it returns a
 * render scale (0.5..1) that keeps the game near the target frame rate. Pure logic: wire
 * `onChange` to `game.setPixelRatioScale`.
 */
export class AdaptiveResolution {

	scale = 1;
	minScale: number;
	maxScale: number;
	targetFps: number;
	enabled = true;
	onChange?: ( scale: number ) => void;
	private samples: number[] = [];
	private cooldown = 0;

	constructor( options: { targetFps?: number; minScale?: number; maxScale?: number; onChange?: ( scale: number ) => void } = {} ) {

		this.targetFps = options.targetFps ?? 58;
		this.minScale = options.minScale ?? 0.5;
		this.maxScale = options.maxScale ?? 1;
		this.onChange = options.onChange;

	}

	/** `frameTime` in seconds (real time, not scaled). */
	sample( frameTime: number ): number {

		if ( ! this.enabled || frameTime <= 0 ) return this.scale;
		this.samples.push( frameTime );
		if ( this.samples.length > 60 ) this.samples.shift();
		this.cooldown -= frameTime;
		if ( this.cooldown > 0 || this.samples.length < 30 ) return this.scale;

		const sorted = [ ...this.samples ].sort( ( a, b ) => a - b );
		const p90 = sorted[ Math.floor( sorted.length * 0.9 ) ];
		const fps = 1 / p90;
		let next = this.scale;
		if ( fps < this.targetFps * 0.9 ) next = Math.max( this.minScale, this.scale - 0.1 );
		else if ( fps > this.targetFps * 1.15 ) next = Math.min( this.maxScale, this.scale + 0.05 );
		if ( next !== this.scale ) {

			this.scale = Math.round( next * 100 ) / 100;
			this.samples.length = 0;
			this.cooldown = 1.5;
			this.onChange?.( this.scale );

		}

		return this.scale;

	}

}

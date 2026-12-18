export interface LoopCallbacks {
	/** Called zero or more times per frame with a constant `dt` (physics, AI, networking ticks). */
	fixedUpdate?: ( dt: number ) => void;
	/** Called once per frame with the variable frame delta; `alpha` is the fixed-step interpolation factor (0..1). */
	update?: ( dt: number, alpha: number ) => void;
	/** Called after update, right before rendering (cameras, UI sync). */
	lateUpdate?: ( dt: number, alpha: number ) => void;
	/** Called once per frame to draw. */
	render?: ( dt: number ) => void;
}

export interface GameLoopOptions {
	/** Fixed simulation rate in Hz. Default 60. */
	fixedRate?: number;
	/** Max fixed steps per frame (spiral-of-death guard). Default 5. */
	maxSubSteps?: number;
	/** Frame deltas above this (seconds) are clamped, e.g. after a tab switch. Default 0.1. */
	maxFrameDelta?: number;
}

/**
 * Fixed-timestep game loop ("Fix Your Timestep") with a variable render step.
 *
 * The loop can also be driven manually with `step(dt)`, which is what unit tests and
 * deterministic replays use.
 */
export class GameLoop {

	readonly fixedDelta: number;
	readonly maxSubSteps: number;
	readonly maxFrameDelta: number;

	/** Scales simulation time (slow motion = 0.25). Does not affect real time. */
	timeScale = 1;
	paused = false;

	/** Total simulated (scaled) time in seconds. */
	elapsed = 0;
	frame = 0;

	private accumulator = 0;
	private lastTime = -1;
	private rafId = 0;
	private running = false;
	private callbacks: LoopCallbacks;

	constructor( callbacks: LoopCallbacks = {}, options: GameLoopOptions = {} ) {

		this.callbacks = callbacks;
		this.fixedDelta = 1 / ( options.fixedRate ?? 60 );
		this.maxSubSteps = options.maxSubSteps ?? 5;
		this.maxFrameDelta = options.maxFrameDelta ?? 0.1;

	}

	setCallbacks( callbacks: LoopCallbacks ): void {

		this.callbacks = callbacks;

	}

	start(): void {

		if ( this.running ) return;
		this.running = true;
		this.lastTime = -1;
		const tick = ( time: number ) => {

			if ( ! this.running ) return;
			this.rafId = requestAnimationFrame( tick );
			const now = time / 1000;
			const dt = this.lastTime < 0 ? 0 : now - this.lastTime;
			this.lastTime = now;
			this.step( dt );

		};

		this.rafId = requestAnimationFrame( tick );

	}

	stop(): void {

		this.running = false;
		cancelAnimationFrame( this.rafId );

	}

	get isRunning(): boolean {

		return this.running;

	}

	/** Advance the loop by a real-time delta (seconds). */
	step( realDelta: number ): void {

		const cb = this.callbacks;
		const frameDelta = Math.min( Math.max( realDelta, 0 ), this.maxFrameDelta );
		const dt = this.paused ? 0 : frameDelta * this.timeScale;

		this.accumulator += dt;
		let steps = 0;
		while ( ! this.paused && this.accumulator >= this.fixedDelta && steps < this.maxSubSteps ) {

			cb.fixedUpdate?.( this.fixedDelta );
			this.accumulator -= this.fixedDelta;
			this.elapsed += this.fixedDelta;
			steps ++;

		}

		// Drop leftover time if we hit the sub-step cap so we do not spiral.
		if ( steps >= this.maxSubSteps ) this.accumulator = Math.min( this.accumulator, this.fixedDelta );

		const alpha = this.accumulator / this.fixedDelta;
		cb.update?.( dt, alpha );
		cb.lateUpdate?.( dt, alpha );
		cb.render?.( frameDelta );
		this.frame ++;

	}

}

import { lerpAngle } from '../core/math.ts';

export interface Snapshot<T> {
	time: number;
	state: T;
}

/**
 * Time-stamped state buffer with interpolation, for smoothing remote entities that are
 * updated at the server patch rate (e.g. 20 Hz) while rendering at 60+ Hz.
 *
 * Render remote entities slightly in the past (`now - delay`) so there are always two
 * snapshots to interpolate between. If data runs out, it extrapolates for up to
 * `maxExtrapolation` seconds, then holds.
 */
export class SnapshotBuffer<T extends Record<string, number | string | boolean>> {

	private buffer: Snapshot<T>[] = [];
	/** Keys that are angles (radians) and must interpolate along the shortest arc. */
	angleKeys: Set<keyof T>;
	maxSize: number;
	maxExtrapolation: number;

	constructor( options: { angleKeys?: ( keyof T )[]; maxSize?: number; maxExtrapolation?: number } = {} ) {

		this.angleKeys = new Set( options.angleKeys ?? [] );
		this.maxSize = options.maxSize ?? 32;
		this.maxExtrapolation = options.maxExtrapolation ?? 0.25;

	}

	push( time: number, state: T ): void {

		const buf = this.buffer;
		// Keep chronological order even if packets arrive out of order.
		let i = buf.length;
		while ( i > 0 && buf[ i - 1 ].time > time ) i --;
		buf.splice( i, 0, { time, state: { ...state } } );
		if ( buf.length > this.maxSize ) buf.shift();

	}

	get size(): number {

		return this.buffer.length;

	}

	get latest(): Snapshot<T> | undefined {

		return this.buffer[ this.buffer.length - 1 ];

	}

	/** Interpolated state at `time`; undefined if empty. */
	sample( time: number ): T | undefined {

		const buf = this.buffer;
		if ( buf.length === 0 ) return undefined;
		if ( buf.length === 1 || time <= buf[ 0 ].time ) return { ...buf[ 0 ].state };

		// Drop snapshots older than the one just before `time` (keep one for interpolation).
		while ( buf.length > 2 && buf[ 1 ].time <= time ) buf.shift();

		const a = buf[ 0 ], b = buf[ 1 ];
		if ( time <= b.time ) return this.mix( a.state, b.state, ( time - a.time ) / ( b.time - a.time || 1 ) );

		// Past the newest snapshot: extrapolate briefly along the last segment. Snapshots that
		// arrived in a burst (tiny time gap) give no usable velocity, so hold the last state.
		const seg = b.time - a.time;
		if ( seg < 0.02 ) return { ...b.state };
		const over = Math.min( time - b.time, this.maxExtrapolation, seg );
		return this.mix( a.state, b.state, 1 + over / seg );

	}

	private mix( a: T, b: T, t: number ): T {

		const out = { ...b } as Record<string, number | string | boolean>;
		for ( const k in a ) {

			const va = a[ k ], vb = b[ k ];
			if ( typeof va === 'number' && typeof vb === 'number' ) out[ k ] = this.angleKeys.has( k ) ? lerpAngle( va, vb, t ) : va + ( vb - va ) * t;

		}

		return out as T;

	}

	clear(): void {

		this.buffer.length = 0;

	}

}

// Small math helpers shared by every layer. No DOM and no three.js here, so
// the simulation can run headless under Node.

export const TAU = Math.PI * 2;

export function clamp( v, lo, hi ) {

	return v < lo ? lo : v > hi ? hi : v;

}

export function clamp01( v ) {

	return v < 0 ? 0 : v > 1 ? 1 : v;

}

export function lerp( a, b, t ) {

	return a + ( b - a ) * t;

}

export function invLerp( a, b, v ) {

	return clamp01( ( v - a ) / ( b - a ) );

}

export function smooth( t ) {

	t = clamp01( t );
	return t * t * ( 3 - 2 * t );

}

export function smoothstep( a, b, v ) {

	return smooth( ( v - a ) / ( b - a ) );

}

/** Frame-rate independent exponential approach factor. */
export function dampK( rate, dt ) {

	return 1 - Math.exp( - rate * dt );

}

export function damp( a, b, rate, dt ) {

	return a + ( b - a ) * dampK( rate, dt );

}

export function wrapAngle( a ) {

	a = ( a + Math.PI ) % TAU;
	if ( a < 0 ) a += TAU;
	return a - Math.PI;

}

export function angleDiff( from, to ) {

	return wrapAngle( to - from );

}

export function approach( v, target, step ) {

	return v < target ? Math.min( v + step, target ) : Math.max( v - step, target );

}

export function dist2D( a, b ) {

	return Math.hypot( a.x - b.x, a.z - b.z );

}

/** Distance from point p to segment ab on the floor plane, plus the segment parameter. */
export function segmentDistance( px, pz, ax, az, bx, bz ) {

	const dx = bx - ax, dz = bz - az;
	const len2 = dx * dx + dz * dz;
	const t = len2 > 1e-9 ? clamp01( ( ( px - ax ) * dx + ( pz - az ) * dz ) / len2 ) : 0;
	return { d: Math.hypot( px - ( ax + dx * t ), pz - ( az + dz * t ) ), t };

}

/** Seeded random generator (mulberry32) so matches and tests are reproducible. */
export class Random {

	constructor( seed = 1 ) {

		this.state = ( seed >>> 0 ) || 1;

	}

	next() {

		let t = this.state = ( this.state + 0x6D2B79F5 ) | 0;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	}

	range( a, b ) {

		return a + ( b - a ) * this.next();

	}

	int( a, b ) {

		return Math.floor( this.range( a, b + 1 ) );

	}

	chance( p ) {

		return this.next() < p;

	}

	/** Shuffles in place. */
	shuffle( list ) {

		for ( let i = list.length - 1; i > 0; i -- ) {

			const j = Math.floor( this.next() * ( i + 1 ) ), t = list[ i ];
			list[ i ] = list[ j ];
			list[ j ] = t;

		}

		return list;

	}

	pick( list ) {

		return list[ Math.floor( this.next() * list.length ) ];

	}

	/** Standard normal sample. */
	gauss() {

		let u = 0;
		while ( u === 0 ) u = this.next();
		return Math.sqrt( - 2 * Math.log( u ) ) * Math.cos( TAU * this.next() );

	}

	/** Weighted pick from [ [ item, weight ], ... ]. */
	weighted( entries ) {

		let total = 0;
		for ( const e of entries ) total += Math.max( 0, e[ 1 ] );
		let r = this.next() * total;
		for ( const e of entries ) {

			r -= Math.max( 0, e[ 1 ] );
			if ( r <= 0 ) return e[ 0 ];

		}

		return entries[ entries.length - 1 ][ 0 ];

	}

}

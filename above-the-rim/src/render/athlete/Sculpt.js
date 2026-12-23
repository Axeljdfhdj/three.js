import { clamp01, smooth, smoothstep } from '../../core/math.js';
import { BONE } from './Rig.js';

// The athlete is sculpted as a signed distance field and turned into triangles
// with surface nets. Each region has its own resolution, but they all sample the
// same field, so neighbouring regions meet without a visible seam.

export const PART = { skin: 0, shoe: 1, hair: 2, jersey: 3, shorts: 4, band: 5 };

// ---------------------------------------------------------------- field

const CONE = 0, ELLIPSOID = 1, BOX = 2;

function cone( a, b, r0, r1, k = 0.02 ) {

	const r = Math.max( r0, r1 );
	return {
		type: CONE, a, b, r0, r1, k,
		cx: ( a[ 0 ] + b[ 0 ] ) / 2, cy: ( a[ 1 ] + b[ 1 ] ) / 2, cz: ( a[ 2 ] + b[ 2 ] ) / 2,
		bound: Math.hypot( a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] ) / 2 + r
	};

}

function ball( c, r, k = 0.02 ) {

	const radii = typeof r === 'number' ? [ r, r, r ] : r;
	return { type: ELLIPSOID, a: c, b: radii, k, cx: c[ 0 ], cy: c[ 1 ], cz: c[ 2 ], bound: Math.max( ...radii ) };

}

function box( c, h, r, k = 0.02 ) {

	return { type: BOX, a: c, b: h, r0: r, k, cx: c[ 0 ], cy: c[ 1 ], cz: c[ 2 ], bound: Math.hypot( ...h ) + r };

}

function carve( prim ) {

	prim.carve = true;
	return prim;

}

function primDistance( q, x, y, z ) {

	const a = q.a, b = q.b;

	if ( q.type === CONE ) {

		const bx = b[ 0 ] - a[ 0 ], by = b[ 1 ] - a[ 1 ], bz = b[ 2 ] - a[ 2 ];
		const px = x - a[ 0 ], py = y - a[ 1 ], pz = z - a[ 2 ];
		const t = clamp01( ( px * bx + py * by + pz * bz ) / ( bx * bx + by * by + bz * bz ) );
		return Math.hypot( px - bx * t, py - by * t, pz - bz * t ) - ( q.r0 + ( q.r1 - q.r0 ) * t );

	}

	const px = x - a[ 0 ], py = y - a[ 1 ], pz = z - a[ 2 ];

	if ( q.type === ELLIPSOID ) {

		const ux = px / b[ 0 ], uy = py / b[ 1 ], uz = pz / b[ 2 ];
		const k0 = Math.hypot( ux, uy, uz );
		if ( k0 < 1e-6 ) return - Math.min( b[ 0 ], b[ 1 ], b[ 2 ] );
		const k1 = Math.hypot( ux / b[ 0 ], uy / b[ 1 ], uz / b[ 2 ] );
		return k0 * ( k0 - 1 ) / k1;

	}

	const dx = Math.abs( px ) - b[ 0 ], dy = Math.abs( py ) - b[ 1 ], dz = Math.abs( pz ) - b[ 2 ];
	return Math.hypot( Math.max( dx, 0 ), Math.max( dy, 0 ), Math.max( dz, 0 ) ) + Math.min( Math.max( dx, dy, dz ), 0 ) - q.r0;

}

/** Smooth union of primitives, mirrored across x = 0. `post` can reshape the result. */
class Field {

	constructor( prims, { mirror = true, post = null } = {} ) {

		this.prims = prims;
		this.active = prims;
		this.mirror = mirror;
		this.post = post;

	}

	/** Keeps only primitives that can influence a block. */
	focus( x, y, z, radius ) {

		const mx = this.mirror ? Math.abs( x ) : x;
		this.active = this.prims.filter( q => Math.hypot( mx - q.cx, y - q.cy, z - q.cz ) < q.bound + radius + q.k + 0.06 + ( this.mirror && mx < radius ? radius : 0 ) );
		return this.active.length > 0;

	}

	at( x, y, z ) {

		const mx = this.mirror ? Math.abs( x ) : x;
		let d = 1;

		for ( const q of this.active ) {

			const e = primDistance( q, mx, y, z ), k = q.k;

			if ( q.carve ) {

				const h = clamp01( 0.5 - 0.5 * ( d + e ) / k );
				d = d + ( - e - d ) * h + k * h * ( 1 - h );

			} else {

				const h = clamp01( 0.5 + 0.5 * ( e - d ) / k );
				d = e + ( d - e ) * h - k * h * ( 1 - h );

			}

		}

		return this.post ? this.post( d, mx, y, z, x ) : d;

	}

}

const TORSO = [
	ball( [ 0, 1.03, - 0.005 ], [ 0.16, 0.115, 0.105 ], 0.03 ),
	ball( [ 0.072, 0.985, - 0.058 ], [ 0.088, 0.105, 0.082 ], 0.03 ),
	ball( [ 0, 1.19, 0.0 ], [ 0.134, 0.17, 0.092 ], 0.05 ),
	ball( [ 0, 1.4, - 0.012 ], [ 0.158, 0.2, 0.115 ], 0.05 ),
	cone( [ 0.03, 1.54, - 0.012 ], [ 0.145, 1.565, - 0.016 ], 0.082, 0.066, 0.04 ),
	ball( [ 0.075, 1.46, 0.066 ], [ 0.084, 0.066, 0.042 ], 0.025 ),
	ball( [ 0.122, 1.405, - 0.035 ], [ 0.058, 0.15, 0.072 ], 0.035 )
];

const NECK = [
	cone( [ 0.02, 1.645, - 0.03 ], [ 0.14, 1.602, - 0.026 ], 0.046, 0.035, 0.04 ),
	cone( [ 0, 1.59, - 0.024 ], [ 0, 1.79, - 0.014 ], 0.06, 0.05, 0.025 ),
	cone( [ 0.028, 1.615, 0.026 ], [ 0.05, 1.8, - 0.018 ], 0.014, 0.015, 0.02 )
];

const ARM = [
	ball( [ 0.205, 1.605, - 0.015 ], [ 0.074, 0.068, 0.069 ], 0.035 ),
	cone( [ 0.2, 1.605, - 0.015 ], [ 0.5, 1.605, - 0.015 ], 0.052, 0.039, 0.02 ),
	ball( [ 0.345, 1.612, 0.014 ], [ 0.1, 0.038, 0.041 ], 0.02 ),
	ball( [ 0.32, 1.6, - 0.045 ], [ 0.11, 0.041, 0.037 ], 0.02 ),
	cone( [ 0.5, 1.605, - 0.015 ], [ 0.78, 1.604, - 0.014 ], 0.041, 0.0265, 0.02 ),
	ball( [ 0.575, 1.606, - 0.012 ], [ 0.092, 0.044, 0.041 ], 0.025 ),
	ball( [ 0.5, 1.605, - 0.045 ], [ 0.022, 0.02, 0.016 ], 0.015 )
];

function hand() {

	const y = 1.602, out = [
		cone( [ 0.765, 1.604, - 0.014 ], [ 0.81, y, - 0.012 ], 0.0262, 0.026, 0.02 ),
		box( [ 0.832, y - 0.001, - 0.01 ], [ 0.034, 0.004, 0.034 ], 0.0125, 0.012 ),
		cone( [ 0.8, y - 0.006, 0.014 ], [ 0.842, y - 0.014, 0.058 ], 0.0165, 0.0115, 0.014 ),
		cone( [ 0.842, y - 0.014, 0.058 ], [ 0.876, y - 0.02, 0.074 ], 0.0115, 0.0088, 0.004 )
	];
	const fingers = [[ 0.031, 0.046, 0.085 ], [ 0.007, 0.011, 0.098 ], [ - 0.017, - 0.024, 0.09 ], [ - 0.04, - 0.055, 0.07 ]];

	for ( const [ z0, z1, len ] of fingers ) {

		const mid = [ 0.872 + len * 0.52, y - 0.004, z0 + ( z1 - z0 ) * 0.55 - 0.01 ];
		out.push( cone( [ 0.866, y + 0.001, z0 - 0.01 ], mid, 0.0105, 0.0095, 0.006 ) );
		out.push( cone( mid, [ 0.872 + len, y - 0.016, z1 - 0.01 ], 0.0095, 0.0078, 0.003 ) );

	}

	return out;

}

const HAND = hand();

const LEG = [
	cone( [ 0.095, 0.99, - 0.005 ], [ 0.1, 0.545, 0.004 ], 0.088, 0.054, 0.03 ),
	ball( [ 0.107, 0.79, 0.028 ], [ 0.056, 0.17, 0.046 ], 0.025 ),
	ball( [ 0.096, 0.76, - 0.034 ], [ 0.052, 0.16, 0.042 ], 0.025 ),
	ball( [ 0.1, 0.537, 0.022 ], [ 0.043, 0.046, 0.036 ], 0.02 ),
	cone( [ 0.1, 0.53, 0 ], [ 0.1, 0.1, - 0.02 ], 0.048, 0.0335, 0.02 ),
	ball( [ 0.106, 0.385, - 0.031 ], [ 0.046, 0.115, 0.043 ], 0.025 ),
	ball( [ 0.092, 0.375, - 0.027 ], [ 0.04, 0.1, 0.04 ], 0.02 )
];

const SHOE = [
	box( [ 0.102, 0.026, - 0.035 ], [ 0.03, 0.01, 0.042 ], 0.016, 0.02 ),
	box( [ 0.109, 0.024, 0.115 ], [ 0.034, 0.008, 0.062 ], 0.016, 0.03 ),
	box( [ 0.104, 0.026, 0.04 ], [ 0.026, 0.01, 0.06 ], 0.014, 0.03 ),
	cone( [ 0.101, 0.075, - 0.045 ], [ 0.108, 0.05, 0.13 ], 0.043, 0.032, 0.03 ),
	ball( [ 0.11, 0.048, 0.155 ], [ 0.044, 0.028, 0.055 ], 0.02 ),
	cone( [ 0.1, 0.09, - 0.028 ], [ 0.1, 0.165, - 0.026 ], 0.048, 0.044, 0.025 ),
	cone( [ 0.102, 0.12, 0.03 ], [ 0.101, 0.182, 0.012 ], 0.026, 0.022, 0.02 ),
	ball( [ 0.1, 0.07, - 0.082 ], [ 0.03, 0.04, 0.014 ], 0.015 )
];

const EYE = [ 0.0315, 1.8745 ];

const HEAD = [
	ball( [ 0, 1.898, - 0.018 ], [ 0.0765, 0.102, 0.096 ], 0.03 ),
	ball( [ 0, 1.845, 0.03 ], [ 0.061, 0.086, 0.062 ], 0.03 ),
	cone( [ 0.053, 1.828, 0.002 ], [ 0.024, 1.784, 0.054 ], 0.0195, 0.0165, 0.018 ),
	ball( [ 0, 1.784, 0.068 ], [ 0.024, 0.0165, 0.0165 ], 0.018 ),
	cone( [ 0.01, 1.8915, 0.0795 ], [ 0.05, 1.8905, 0.0535 ], 0.0085, 0.0075, 0.014 ),
	ball( [ 0.042, 1.852, 0.054 ], [ 0.021, 0.015, 0.018 ], 0.022 ),
	carve( ball( [ EYE[ 0 ], EYE[ 1 ], 0.0955 ], [ 0.017, 0.0105, 0.016 ], 0.012 ) ),
	ball( [ EYE[ 0 ], EYE[ 1 ], 0.0715 ], 0.0142, 0.002 ),
	cone( [ 0, 1.884, 0.0835 ], [ 0, 1.848, 0.104 ], 0.0075, 0.0115, 0.01 ),
	ball( [ 0.0105, 1.8445, 0.0945 ], [ 0.0085, 0.0075, 0.0095 ], 0.006 ),
	ball( [ 0, 1.813, 0.066 ], [ 0.03, 0.02, 0.022 ], 0.016 ),
	ball( [ 0, 1.8172, 0.0845 ], [ 0.02, 0.0055, 0.0068 ], 0.006 ),
	ball( [ 0, 1.8072, 0.0832 ], [ 0.0165, 0.006, 0.0068 ], 0.0035 ),
	ball( [ 0.0795, 1.868, - 0.012 ], [ 0.0085, 0.029, 0.0175 ], 0.008 ),
	carve( ball( [ 0.088, 1.87, - 0.006 ], [ 0.006, 0.017, 0.009 ], 0.006 ) )
];

const body = new Field( [ ...TORSO, ...NECK, ...ARM, ...HAND, ...LEG ] );
const headField = new Field( [ ...NECK, ...HEAD, ...TORSO.slice( 4, 5 ) ] );
const shoeField = new Field( SHOE, { post: ( d, x, y ) => Math.max( d, - y ) } );

// Uniform: the torso with room to breathe, straight through the waist.
const jerseyField = new Field( [
	...TORSO.slice( 2 ),
	ball( [ 0, 1.13, 0.002 ], [ 0.15, 0.32, 0.108 ], 0.06 ),
	ball( [ 0, 1.34, - 0.005 ], [ 0.168, 0.22, 0.122 ], 0.05 ),
	cone( [ 0.02, 1.6, - 0.02 ], [ 0.14, 1.592, - 0.02 ], 0.066, 0.05, 0.04 )
], { post: ( d, x, y, z ) => d - 0.011 + 0.02 * smoothstep( 1.1, 1.05, y ) - 0.0035 * Math.sin( x * 38 + Math.sin( y * 21 ) * 1.4 ) * smoothstep( 1.4, 1.1, y ) - 0.0025 * Math.sin( z * 52 + y * 17 ) * smoothstep( 1.45, 1.15, y ) } );

const shortsField = new Field( [
	ball( [ 0, 1.06, - 0.006 ], [ 0.181, 0.2, 0.137 ], 0.04 ),
	ball( [ 0.075, 0.985, - 0.056 ], [ 0.1, 0.12, 0.092 ], 0.04 )
], {
	post: ( d, x, y, z ) => {

		// A flared, slightly pleated tube around each thigh.
		const t = clamp01( ( 1.03 - y ) / 0.45 );
		const cx = 0.093 + 0.034 * t, rx = 0.098 + 0.012 * t, rz = 0.112 + 0.024 * t;
		const a = Math.atan2( z, x - cx );
		const pleat = 1 + 0.035 * t * Math.sin( a * 7 + 0.6 ) + 0.02 * t * Math.sin( a * 11 );
		const ux = ( x - cx ) / rx / pleat, uz = z / rz / pleat;
		const tube = ( Math.hypot( ux, uz ) - 1 ) * 0.105;
		const e = Math.max( tube, y - 1.05 );
		const h = clamp01( 0.5 + 0.5 * ( e - d ) / 0.03 );
		return e + ( d - e ) * h - 0.03 * h * ( 1 - h );

	}
} );

/** Height of the hairline at a depth on the head. */
export function hairline( x, z ) {

	return 1.947 - ( 0.082 - z ) * 0.76 - 0.012 * smoothstep( 0.03, 0.06, x ) * smoothstep( 0.0, 0.06, z );

}

function scalp( grow, more = [], shape = null ) {

	return new Field( [ ball( [ 0, 1.898, - 0.018 ], [ 0.0765 + grow, 0.102 + grow, 0.096 + grow ], 0.02 ), ...more ], {
		post: ( d, x, y, z, sx ) => {

			// Thins out towards the hairline so the edge has no step.
			const edge = y - hairline( x, z );
			return Math.max( ( shape ? shape( d, x, y, z, sx ) : d ) + ( grow + 0.001 ) * ( 1 - smoothstep( 0, 0.022, edge ) ), - edge * 0.8 );

		}
	} );

}

function bumps( x, y, z, f ) {

	return Math.sin( x * f ) * Math.sin( y * f + 1.3 ) * Math.sin( z * f + 0.7 );

}

const HAIR = {
	buzz: () => scalp( 0.004 ),
	fade: () => scalp( 0.004, [ ball( [ 0, 1.945, - 0.016 ], [ 0.072, 0.073, 0.092 ], 0.02 ) ], ( d, x, y, z, sx ) => d - 0.003 * bumps( sx, y, z, 190 ) * smoothstep( 1.93, 1.97, y ) ),
	afro: () => new Field( [ ball( [ 0, 1.945, - 0.028 ], [ 0.138, 0.132, 0.138 ], 0.02 ) ], { post: ( d, x, y, z, sx ) => Math.max( d - 0.0045 * bumps( sx, y, z, 95 ) - 0.002 * bumps( sx, y, z, 230 ), ( hairline( x, z ) - 0.012 - y ) * 0.8 ) } ),
	flat: () => scalp( 0.006, [ box( [ 0, 1.985, - 0.016 ], [ 0.05, 0.035, 0.062 ], 0.018, 0.012 ) ], ( d, x, y, z, sx ) => Math.max( d - 0.0015 * bumps( sx, y, z, 260 ), y - 2.045 ) ),
	curls: () => {

		const more = [];
		for ( let i = 0; i < 46; i ++ ) {

			// Spiral of coils over the crown
			const t = ( i + 0.5 ) / 46, el = Math.acos( 1 - t * 0.86 ), az = i * 2.39996;
			more.push( ball( [ Math.sin( el ) * Math.cos( az ) * 0.08, 1.902 + Math.cos( el ) * 0.108, - 0.018 + Math.sin( el ) * Math.sin( az ) * 0.099 ], 0.0185, 0.004 ) );

		}

		const f = scalp( 0.006, more );
		f.mirror = false;
		return f;

	},
	braids: () => {

		const f = scalp( 0.007, [], ( d, x, y, z ) => d - 0.0055 * ( Math.abs( Math.sin( x * 145 ) ) - 0.5 ) - 0.0016 * Math.sin( ( z - y ) * 420 ) );
		const strands = [];
		for ( let i = 0; i < 5; i ++ ) {

			const x = 0.008 + i * 0.0145;
			strands.push( cone( [ x * 0.95, 1.86, - 0.098 + i * i * 0.0022 ], [ x * 1.12, 1.725 + i * 0.006, - 0.098 + i * i * 0.0026 ], 0.0085, 0.006, 0.002 ) );

		}

		const tail = new Field( strands ), base = f.post, inner = f;
		f.prims = f.active = [ ...f.prims, ...strands ];
		f.post = ( d, x, y, z, sx ) => {

			tail.active = inner.active.filter( q => q.type === CONE );
			return Math.min( base( d, x, y, z, sx ), tail.active.length ? tail.at( x, y, z ) - 0.0012 * Math.sin( y * 420 ) : 1 );

		};

		return f;

	},
	bun: () => {

		const f = scalp( 0.006, [], ( d, x, y, z, sx ) => d - 0.0014 * Math.sin( sx * 330 ) );
		const base = f.post, knot = ball( [ 0, 1.982, - 0.112 ], [ 0.042, 0.038, 0.036 ], 0.01 );
		f.prims = f.active = [ ...f.prims, Object.assign( ball( [ 0, 1.982, - 0.112 ], 0.0001 ), { bound: 0.05 } ) ];
		f.post = ( d, x, y, z, sx ) => Math.min( base( d, x, y, z, sx ), primDistance( knot, x, y, z ) - 0.0018 * Math.sin( Math.atan2( x, y - 1.982 ) * 9 ) );
		return f;

	}
};

// ---------------------------------------------------------------- skinning

const W = new Float32Array( 23 );

function put( bone, value ) {

	W[ bone ] += value;

}

/** Writes bone weights for a canonical point. */
function weigh( part, x, y, z ) {

	W.fill( 0 );
	const a = Math.abs( x ), left = x >= 0;
	const s = left ? 0 : 1;

	if ( part === PART.hair || y > 1.78 && a < 0.15 ) {

		// Long braids follow the neck a little.
		const n = part === PART.hair ? smoothstep( 1.8, 1.7, y ) * 0.4 : 0;
		put( BONE.head, 1 - n );
		put( BONE.neck, n );
		return;

	}

	if ( part === PART.shoe || part === PART.skin && y < 0.62 && a < 0.4 ) {

		const shin = 1 - smoothstep( 0.075, 0.15, y ), foot = part === PART.shoe ? Math.max( shin, 1 - smoothstep( 0.12, 0.2, y ) ) : shin;
		const thigh = smoothstep( 0.485, 0.59, y );
		const toe = smoothstep( 0.095, 0.16, z ) * foot;
		put( BONE.thighL + s * 4, thigh );
		put( BONE.shinL + s * 4, ( 1 - thigh ) * ( 1 - foot ) );
		put( BONE.footL + s * 4, foot - toe );
		put( BONE.toeL + s * 4, toe );
		return;

	}

	if ( part === PART.shorts || part === PART.skin && y < 1.0 ) {

		const cloth = part === PART.shorts;
		const hip = cloth ? smoothstep( 0.84, 1.04, y - Math.max( 0, - z ) * 0.25 ) : smoothstep( 0.88, 1.05, y );
		const share = 0.5 + 0.5 * smooth( ( a - 0 ) / 0.035 );
		put( BONE.hips, hip );
		put( BONE.thighL + s * 4, ( 1 - hip ) * share );
		put( BONE.thighL + ( 1 - s ) * 4, ( 1 - hip ) * ( 1 - share ) );
		return;

	}

	const jersey = part === PART.jersey;
	const o = s * 5;
	const reach = smoothstep( 1.4, 1.54, y );
	const arm = smoothstep( 0.135, 0.24, a ) * reach * ( jersey ? 0.3 : 1 );
	const clav = smoothstep( 0.05, 0.16, a ) * smoothstep( 1.45, 1.58, y ) * 0.85 * ( 1 - arm );
	let rest = 1 - arm - clav;

	if ( arm > 0 ) {

		const fore = smoothstep( 0.452, 0.548, a ), palm = smoothstep( 0.742, 0.8, a );
		const thumb = z > 0.038 && a < 0.9;
		const fingers = thumb ? 0 : smoothstep( 0.858, 0.888, a );
		put( BONE.armL + o, arm * ( 1 - fore ) );
		put( BONE.foreL + o, arm * fore * ( 1 - palm ) );
		put( BONE.handL + o, arm * palm * ( 1 - fingers ) );
		put( BONE.fingL + o, arm * fingers );

	}

	put( BONE.clavL + o, clav );
	const head = jersey ? 0 : smoothstep( 1.735, 1.79, y ), neck = jersey ? 0 : smoothstep( 1.61, 1.7, y ) * smoothstep( 0.15, 0.08, a );
	put( BONE.head, rest * head );
	rest *= 1 - head;
	put( BONE.neck, rest * neck );
	rest *= 1 - neck;
	const chest = smoothstep( 1.2, 1.42, y ), spine = smoothstep( 1.02, 1.2, y );
	put( BONE.chest, rest * chest );
	put( BONE.spine, rest * ( 1 - chest ) * spine );
	put( BONE.hips, rest * ( 1 - chest ) * ( 1 - spine ) );

}

// ---------------------------------------------------------------- meshing

/**
 * Surface nets over a box. Vertices are projected on to the surface and take
 * their normals from the field, so shading is smooth at any resolution.
 */
function polygonize( field, part, min, max, cell, out, { skip = null, open = false } = {} ) {

	const nx = Math.max( 2, Math.round( ( max[ 0 ] - min[ 0 ] ) / cell ) ), ny = Math.max( 2, Math.round( ( max[ 1 ] - min[ 1 ] ) / cell ) ), nz = Math.max( 2, Math.round( ( max[ 2 ] - min[ 2 ] ) / cell ) );
	const sx = nx + 1, sy = ny + 1, sz = nz + 1;
	const grid = new Float32Array( sx * sy * sz ).fill( 1 );
	const B = 6, half = cell * B / 2;

	for ( let bz = 0; bz < sz; bz += B ) for ( let by = 0; by < sy; by += B ) for ( let bx = 0; bx < sx; bx += B ) {

		if ( ! field.focus( min[ 0 ] + ( bx + B / 2 ) * cell, min[ 1 ] + ( by + B / 2 ) * cell, min[ 2 ] + ( bz + B / 2 ) * cell, half * 1.75 ) && ! field.post ) continue;

		for ( let k = bz; k < Math.min( bz + B, sz ); k ++ ) for ( let j = by; j < Math.min( by + B, sy ); j ++ ) {

			let o = bx + sx * ( j + sy * k );
			for ( let i = bx; i < Math.min( bx + B, sx ); i ++ ) grid[ o ++ ] = field.at( min[ 0 ] + i * cell, min[ 1 ] + j * cell, min[ 2 ] + k * cell );

		}

	}

	field.active = field.prims;
	const index = new Int32Array( nx * ny * nz ).fill( - 1 );
	const corner = new Float32Array( 8 );

	for ( let k = 0; k < nz; k ++ ) for ( let j = 0; j < ny; j ++ ) for ( let i = 0; i < nx; i ++ ) {

		let mask = 0;

		for ( let c = 0; c < 8; c ++ ) {

			const v = grid[ i + ( c & 1 ) + sx * ( j + ( c >> 1 & 1 ) + sy * ( k + ( c >> 2 ) ) ) ];
			corner[ c ] = v;
			if ( v < 0 ) mask |= 1 << c;

		}

		if ( mask === 0 || mask === 255 ) continue;
		let px = 0, py = 0, pz = 0, n = 0;

		for ( let c = 0; c < 8; c ++ ) for ( let axis = 1; axis < 8; axis <<= 1 ) {

			if ( c & axis ) continue;
			const d = c | axis, va = corner[ c ], vb = corner[ d ];
			if ( va < 0 === vb < 0 ) continue;
			const t = va / ( va - vb );
			px += ( c & 1 ) + ( axis === 1 ? t : 0 );
			py += ( c >> 1 & 1 ) + ( axis === 2 ? t : 0 );
			pz += ( c >> 2 ) + ( axis === 4 ? t : 0 );
			n ++;

		}

		let x = min[ 0 ] + ( i + px / n ) * cell, y = min[ 1 ] + ( j + py / n ) * cell, z = min[ 2 ] + ( k + pz / n ) * cell;
		if ( skip && skip( x, y, z ) ) continue;
		const e = cell * 0.18;
		let gx = 0, gy = 1, gz = 0;
		field.focus( x, y, z, cell * 2 );

		for ( let step = 0; step < 2; step ++ ) {

			const d = field.at( x, y, z );
			gx = field.at( x + e, y, z ) - field.at( x - e, y, z );
			gy = field.at( x, y + e, z ) - field.at( x, y - e, z );
			gz = field.at( x, y, z + e ) - field.at( x, y, z - e );
			const len = Math.hypot( gx, gy, gz ) || 1;
			gx /= len;
			gy /= len;
			gz /= len;

			if ( step === 0 ) {

				const move = Math.max( - cell * 0.7, Math.min( cell * 0.7, d / Math.min( 1.5, Math.max( 0.6, len / ( 2 * e ) ) ) ) );
				x -= gx * move;
				y -= gy * move;
				z -= gz * move;

			}

		}

		// Open garments end in a straight hem instead of following the grid.
		if ( open && j === 0 ) y = min[ 1 ];
		if ( open && j === ny - 1 ) y = max[ 1 ];
		index[ i + nx * ( j + ny * k ) ] = out.position.length / 3;
		out.position.push( x, y, z );
		out.normal.push( gx, gy, gz );
		out.part.push( part );
		weigh( part, x, y, z );
		pushWeights( out );

	}

	const at = ( i, j, k ) => index[ i + nx * ( j + ny * k ) ];
	const quad = ( a, b, c, d, flip ) => {

		if ( a < 0 || b < 0 || c < 0 || d < 0 ) return;
		if ( flip ) out.index.push( a, c, b, a, d, c );
		else out.index.push( a, b, c, a, c, d );

	};

	for ( let k = 0; k < nz; k ++ ) for ( let j = 0; j < ny; j ++ ) for ( let i = 0; i < nx; i ++ ) {

		const v = grid[ i + sx * ( j + sy * k ) ] < 0;
		if ( j > 0 && k > 0 && v !== grid[ i + 1 + sx * ( j + sy * k ) ] < 0 ) quad( at( i, j - 1, k - 1 ), at( i, j, k - 1 ), at( i, j, k ), at( i, j - 1, k ), ! v );
		if ( i > 0 && k > 0 && v !== grid[ i + sx * ( j + 1 + sy * k ) ] < 0 ) quad( at( i - 1, j, k - 1 ), at( i - 1, j, k ), at( i, j, k ), at( i, j, k - 1 ), ! v );
		if ( i > 0 && j > 0 && v !== grid[ i + sx * ( j + sy * ( k + 1 ) ) ] < 0 ) quad( at( i - 1, j - 1, k ), at( i, j - 1, k ), at( i, j, k ), at( i - 1, j, k ), ! v );

	}

}

const order = [];

function pushWeights( out ) {

	order.length = 0;
	for ( let i = 0; i < W.length; i ++ ) if ( W[ i ] > 0.002 ) order.push( i );
	order.sort( ( a, b ) => W[ b ] - W[ a ] );
	let sum = 0;
	for ( let i = 0; i < 4; i ++ ) sum += i < order.length ? W[ order[ i ] ] : 0;

	for ( let i = 0; i < 4; i ++ ) {

		const bone = i < order.length ? order[ i ] : 0;
		out.skinIndex.push( bone );
		out.skinWeight.push( i < order.length ? W[ bone ] / sum : 0 );

	}

}

function emptyMesh() {

	return { position: [], normal: [], part: [], skinIndex: [], skinWeight: [], index: [] };

}

function finish( m ) {

	return {
		position: new Float32Array( m.position ), normal: new Float32Array( m.normal ), part: new Float32Array( m.part ),
		skinIndex: new Uint8Array( m.skinIndex ), skinWeight: new Float32Array( m.skinWeight ), index: new Uint32Array( m.index ), count: m.position.length / 3
	};

}

const cache = new Map();

const DETAIL = [ 1, 1.36, 1.9 ];

/** Everything except hair, at level of detail 0 ( portraits ), 1 ( matches ) or 2 ( slow devices ). */
export function sculptBody( lod ) {

	const key = 'body' + lod;
	if ( cache.has( key ) ) return cache.get( key );
	const k = DETAIL[ lod ], m = emptyMesh();
	const limbs = 0.0135 * k, palm = 0.0054 * k, face = 0.0062 * k, shoe = 0.0088 * k, cloth = 0.0145 * k;
	const covered = ( x, y ) => Math.abs( x ) < 0.17 && y > 0.66 && y < 1.43 || y > 1 && y < 1.2;

	polygonize( body, PART.skin, [ - 0.17, 1.38, - 0.15 ], [ 0.17, 1.745, 0.14 ], limbs, m, { skip: covered } );

	for ( const s of [ 1, - 1 ] ) {

		const span = ( a, b, lo, hi ) => s > 0 ? [[ a, lo[ 0 ], lo[ 1 ] ], [ b, hi[ 0 ], hi[ 1 ] ]] : [[ - b, lo[ 0 ], lo[ 1 ] ], [ - a, hi[ 0 ], hi[ 1 ] ]];
		polygonize( body, PART.skin, ...span( 0.17 - limbs * 1.4, 0.77, [ 1.4, - 0.12 ], [ 1.7, 0.1 ] ), limbs, m );
		polygonize( body, PART.skin, ...span( 0.77 - limbs * 1.4 - palm, 1.0, [ 1.55, - 0.09 ], [ 1.65, 0.1 ] ), palm, m );
		polygonize( body, PART.skin, ...span( 0.0, 0.21, [ 0.14, - 0.12 ], [ 0.72, 0.12 ] ), limbs, m );
		polygonize( shoeField, PART.shoe, ...span( 0.02, 0.19, [ - 0.012, - 0.12 ], [ 0.215, 0.235 ] ), shoe, m, { skip: ( x, y ) => y > 0.2 } );

	}

	polygonize( headField, PART.skin, [ - 0.105, 1.745 - limbs * 1.4 - face, - 0.13 ], [ 0.105, 2.02, 0.13 ], face, m );
	polygonize( jerseyField, PART.jersey, [ - 0.235, 1.045, - 0.2 ], [ 0.235, 1.69, 0.18 ], cloth, m );
	polygonize( shortsField, PART.shorts, [ - 0.28, 0.6, - 0.22 ], [ 0.28, 1.085, 0.2 ], cloth, m, { open: true } );
	const result = finish( m );
	cache.set( key, result );
	return result;

}

/** Elastic headband: a slightly tilted elliptical strip. */
export function sculptHeadband() {

	if ( cache.has( 'headband' ) ) return cache.get( 'headband' );
	const m = emptyMesh(), N = 44, rows = [[ - 0.0145, 0.0845, 0.1035 ], [ - 0.011, 0.0885, 0.1075 ], [ 0.011, 0.0885, 0.1075 ], [ 0.0145, 0.0845, 0.1035 ]];

	for ( let i = 0; i < N; i ++ ) {

		const a = i / N * Math.PI * 2, c = Math.cos( a ), s = Math.sin( a );

		for ( const [ dy, rx, rz ] of rows ) {

			const z = s * rz - 0.018;
			m.position.push( c * rx, 1.928 + ( z + 0.02 ) * 0.1 + dy, z );
			const ny = dy * 40, n = Math.hypot( c, s, ny );
			m.normal.push( c / n, ny / n, s / n );
			m.part.push( PART.band );
			weigh( PART.hair, 0, 1.93, 0 );
			pushWeights( m );

		}

		for ( let r = 0; r < 3; r ++ ) {

			const p = i * 4 + r, q = ( i + 1 ) % N * 4 + r;
			m.index.push( p, p + 1, q, q, p + 1, q + 1 );

		}

	}

	const result = finish( m );
	cache.set( 'headband', result );
	return result;

}

/** Hair mesh for a style, or null when it is only painted on. */
export function sculptHair( style, lod ) {

	if ( ! HAIR[ style ] ) return null;
	const key = style + lod;
	if ( cache.has( key ) ) return cache.get( key );
	const fine = style === 'curls' || style === 'braids' ? 0.0062 : 0.0085, m = emptyMesh();
	polygonize( HAIR[ style ](), PART.hair, [ - 0.16, style === 'braids' ? 1.7 : 1.78, - 0.185 ], [ 0.16, 2.1, 0.13 ], fine * [ 1, 1.25, 1.7 ][ lod ], m );
	const result = finish( m );
	cache.set( key, result );
	return result;

}

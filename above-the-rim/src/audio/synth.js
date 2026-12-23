import { Random, TAU, clamp } from '../core/math.js';

// Every sound in the game is computed here as raw samples. No recordings are used.
// Each recipe is a function ( rate ) => Float32Array ( mono ) or [ left, right ].

function buffer( rate, seconds ) {

	return new Float32Array( Math.ceil( rate * seconds ) );

}

/** Two pole resonator, used for bodies, formants and air. */
class Resonator {

	constructor( rate, freq, q ) {

		const w = TAU * freq / rate, a = Math.sin( w ) / ( 2 * q ), n = 1 + a;
		this.b = a / n;
		this.a1 = - 2 * Math.cos( w ) / n;
		this.a2 = ( 1 - a ) / n;
		this.x1 = this.x2 = this.y1 = this.y2 = 0;

	}

	run( x ) {

		const y = this.b * ( x - this.x2 ) - this.a1 * this.y1 - this.a2 * this.y2;
		this.x2 = this.x1;
		this.x1 = x;
		this.y2 = this.y1;
		this.y1 = y;
		return y;

	}

}

function normalize( out, peak = 0.9 ) {

	let m = 0;
	for ( const v of out ) m = Math.max( m, Math.abs( v ) );
	if ( m > 0 ) for ( let i = 0; i < out.length; i ++ ) out[ i ] *= peak / m;
	return out;

}

/** Sum of decaying partials plus a noise strike. */
function struck( rate, seconds, partials, { noise = 0, noiseFreq = 2000, noiseQ = 0.7, noiseDecay = 60, seed = 1, drop = 0 } = {} ) {

	const out = buffer( rate, seconds ), rng = new Random( seed ), air = new Resonator( rate, noiseFreq, noiseQ );
	const phases = partials.map( () => 0 );

	for ( let i = 0; i < out.length; i ++ ) {

		const t = i / rate;
		let v = 0;

		partials.forEach( ( [ f, amp, decay ], k ) => {

			phases[ k ] += TAU * f * ( 1 + drop * Math.exp( - t * 45 ) ) / rate;
			v += Math.sin( phases[ k ] ) * amp * Math.exp( - t * decay );

		} );

		v += air.run( rng.range( - 1, 1 ) ) * noise * Math.exp( - t * noiseDecay );
		out[ i ] = v * Math.min( 1, t * 1400 );

	}

	return normalize( out );

}

/** One voice of a crowd: a rough glottal pulse through two formants. */
function voice( out, rate, start, length, pitch, formants, amp, rng, shape ) {

	const a = new Resonator( rate, formants[ 0 ], 5 ), b = new Resonator( rate, formants[ 1 ], 7 );
	let phase = rng.next(), drift = 0;
	const n = Math.floor( length * rate ), s = Math.floor( start * rate );

	for ( let i = 0; i < n; i ++ ) {

		const k = i / n;
		if ( i % 64 === 0 ) drift = drift * 0.9 + rng.range( - 0.02, 0.02 );
		phase += pitch * shape( k ) * ( 1 + drift ) / rate;
		const saw = 1 - 2 * ( phase - Math.floor( phase ) );
		const env = Math.sin( Math.PI * Math.min( 1, k * 1.02 ) ) ** 0.6;
		const v = ( a.run( saw ) + b.run( saw ) * 0.6 + rng.range( - 0.05, 0.05 ) ) * env * amp;
		out[ ( s + i ) % out.length ] += v;

	}

}

const VOWELS = [[ 730, 1090 ], [ 570, 840 ], [ 520, 1190 ], [ 640, 1700 ], [ 400, 800 ]];

export const RECIPES = {

	bounce: rate => struck( rate, 0.32, [[ 92, 1, 17 ], [ 178, 0.55, 26 ], [ 331, 0.24, 42 ], [ 905, 0.09, 60 ]], { noise: 1.5, noiseFreq: 760, noiseDecay: 95, drop: 0.55, seed: 2 } ),
	bounceStreet: rate => struck( rate, 0.26, [[ 118, 1, 24 ], [ 236, 0.4, 36 ], [ 1210, 0.12, 70 ]], { noise: 2.4, noiseFreq: 1500, noiseDecay: 110, drop: 0.4, seed: 3 } ),
	catch: rate => struck( rate, 0.16, [[ 210, 0.7, 48 ], [ 420, 0.3, 65 ]], { noise: 3.2, noiseFreq: 1250, noiseDecay: 75, seed: 4 } ),
	slap: rate => struck( rate, 0.18, [[ 300, 0.5, 45 ]], { noise: 4.5, noiseFreq: 2100, noiseDecay: 60, seed: 5 } ),
	thud: rate => struck( rate, 0.24, [[ 74, 1, 20 ], [ 131, 0.4, 32 ]], { noise: 1.1, noiseFreq: 380, noiseDecay: 45, drop: 0.3, seed: 6 } ),
	rim: rate => struck( rate, 1.1, [[ 411, 0.75, 9 ], [ 596, 0.5, 7 ], [ 1043, 0.62, 6 ], [ 1487, 0.4, 8 ], [ 2214, 0.3, 11 ], [ 3127, 0.18, 15 ], [ 137, 0.8, 22 ]], { noise: 1.2, noiseFreq: 3000, noiseDecay: 70, seed: 7 } ),
	board: rate => struck( rate, 0.5, [[ 148, 1, 15 ], [ 262, 0.6, 19 ], [ 517, 0.34, 25 ], [ 1130, 0.12, 32 ]], { noise: 1.4, noiseFreq: 900, noiseDecay: 60, seed: 8 } ),
	step: rate => struck( rate, 0.09, [[ 120, 0.5, 60 ]], { noise: 2.2, noiseFreq: 620, noiseDecay: 80, seed: 9 } ),

	/** Leather through cord: a quick bright rush with a soft tail and tiny snaps. */
	swish( rate ) {

		const out = buffer( rate, 0.5 ), rng = new Random( 10 );
		const hi = new Resonator( rate, 5200, 0.9 ), mid = new Resonator( rate, 2500, 1.3 );

		for ( let i = 0; i < out.length; i ++ ) {

			const t = i / rate, n = rng.range( - 1, 1 );
			const env = Math.min( 1, t / 0.035 ) * Math.exp( - Math.max( 0, t - 0.05 ) * 11 );
			const flutter = 0.72 + 0.28 * Math.sin( TAU * 38 * t + Math.sin( t * 90 ) );
			out[ i ] = ( hi.run( n ) * 0.8 + mid.run( n ) * 0.9 ) * env * flutter;

		}

		return normalize( out );

	},

	/** Rubber sticking and slipping on varnish. */
	squeak( rate ) {

		const out = buffer( rate, 0.16 ), rng = new Random( 11 );
		const body = new Resonator( rate, 2700, 3 );
		let phase = 0;

		for ( let i = 0; i < out.length; i ++ ) {

			const t = i / rate, k = i / out.length;
			const f = 1750 + 900 * Math.sin( k * 2.6 ) + rng.range( - 60, 60 ) + 140 * Math.sin( TAU * 85 * t );
			phase += f / rate;
			const tri = Math.abs( ( phase % 1 ) * 4 - 2 ) - 1;
			out[ i ] = body.run( tri + rng.range( - 0.25, 0.25 ) ) * Math.sin( Math.PI * k ) ** 0.8 * ( 0.7 + 0.3 * Math.sin( TAU * 60 * t ) );

		}

		return normalize( out );

	},

	/** Pea whistle: two close tones beaten by the pea. */
	whistle( rate ) {

		const out = buffer( rate, 0.62 ), rng = new Random( 12 ), air = new Resonator( rate, 3100, 1.4 );
		let a = 0, b = 0;

		for ( let i = 0; i < out.length; i ++ ) {

			const t = i / rate, pea = 0.5 + 0.5 * Math.sin( TAU * 41 * t );
			const f = 2850 - 420 * Math.exp( - t * 40 ) + pea * 70;
			a += TAU * f / rate;
			b += TAU * f * 1.063 / rate;
			const env = Math.min( 1, t / 0.018 ) * clamp( ( 0.62 - t ) / 0.07, 0, 1 );
			out[ i ] = ( ( Math.sin( a ) + Math.sin( b ) * 0.7 ) * ( 0.45 + 0.55 * pea ) + air.run( rng.range( - 1, 1 ) ) * 1.4 ) * env;

		}

		return normalize( out, 0.8 );

	},

	horn( rate ) {

		const out = buffer( rate, 1.25 ), low = new Resonator( rate, 520, 0.8 ), high = new Resonator( rate, 1400, 1 );
		const tones = [ 196, 246.9, 293.7, 392.4, 197.1 ], phases = tones.map( () => 0 );

		for ( let i = 0; i < out.length; i ++ ) {

			const t = i / rate;
			let v = 0;
			tones.forEach( ( f, k ) => {

				phases[ k ] += f / rate;
				v += 1 - 2 * ( phases[ k ] % 1 );

			} );
			const env = Math.min( 1, t / 0.02 ) * clamp( ( 1.25 - t ) / 0.18, 0, 1 );
			out[ i ] = Math.tanh( ( low.run( v ) + high.run( v ) * 0.7 ) * 1.2 ) * env;

		}

		return normalize( out, 0.8 );

	},

	tick: rate => struck( rate, 0.09, [[ 1046, 1, 55 ], [ 2093, 0.3, 70 ]], { seed: 13 } ),
	uiMove: rate => struck( rate, 0.05, [[ 640, 0.7, 95 ], [ 1280, 0.2, 120 ]], { noise: 0.5, noiseFreq: 2600, noiseDecay: 160, seed: 14 } ),
	uiAccept: rate => struck( rate, 0.2, [[ 392, 0.8, 24 ], [ 587.3, 0.6, 19 ], [ 1174, 0.12, 30 ]], { noise: 0.6, noiseFreq: 1400, noiseDecay: 120, seed: 15 } ),
	uiBack: rate => struck( rate, 0.15, [[ 330, 0.8, 32 ], [ 247, 0.5, 28 ]], { noise: 0.4, noiseFreq: 900, noiseDecay: 120, seed: 16 } ),

	/** A ladder of three bell tones for a perfect release. */
	perfect( rate ) {

		const out = buffer( rate, 0.7 );
		[ 784, 987.8, 1174.7 ].forEach( ( f, k ) => {

			const at = Math.floor( k * 0.045 * rate );
			for ( let i = at; i < out.length; i ++ ) {

				const t = ( i - at ) / rate;
				out[ i ] += ( Math.sin( TAU * f * t ) + 0.35 * Math.sin( TAU * f * 2.76 * t ) * Math.exp( - t * 16 ) ) * Math.exp( - t * 8 ) * Math.min( 1, t * 600 );

			}

		} );
		return normalize( out, 0.7 );

	},

	reward( rate ) {

		const out = buffer( rate, 1.5 );
		[ 392, 523.3, 659.3, 784, 1046.5 ].forEach( ( f, k ) => {

			const at = Math.floor( k * 0.085 * rate );
			for ( let i = at; i < out.length; i ++ ) {

				const t = ( i - at ) / rate;
				out[ i ] += ( Math.sin( TAU * f * t ) + 0.4 * Math.sin( TAU * f * 2 * t ) + 0.15 * Math.sin( TAU * f * 3.01 * t ) ) * Math.exp( - t * 3.6 ) * Math.min( 1, t * 300 );

			}

		} );
		return normalize( out, 0.7 );

	},

	/** Loopable murmur of a few hundred people. */
	murmur( rate ) {

		const seconds = 7, L = buffer( rate, seconds ), R = buffer( rate, seconds ), rng = new Random( 17 );
		for ( let i = 0; i < 190; i ++ ) {

			const out = rng.chance( 0.5 ) ? L : R, high = rng.chance( 0.45 );
			voice( out, rate, rng.range( 0, seconds ), rng.range( 0.14, 0.5 ), high ? rng.range( 175, 260 ) : rng.range( 92, 150 ), rng.pick( VOWELS ), rng.range( 0.2, 1 ), rng, k => 1 + 0.12 * Math.sin( k * 5 ) );

		}

		// Air conditioning and room tone, crossfaded so the loop has no seam
		for ( const out of [ L, R ] ) {

			const low = new Resonator( rate, 240, 0.5 ), n = out.length, fade = Math.floor( rate * 0.5 );
			const air = new Float32Array( n + fade );
			for ( let i = 0; i < air.length; i ++ ) air[ i ] = low.run( rng.range( - 1, 1 ) ) * 0.4;
			for ( let i = 0; i < n; i ++ ) out[ i ] += i < fade ? air[ i ] * i / fade + air[ n + i ] * ( 1 - i / fade ) : air[ i ];
			normalize( out, 0.7 );

		}

		return [ L, R ];

	},

	/** Loopable roar used under exciting moments. */
	roar( rate ) {

		const seconds = 5, L = buffer( rate, seconds ), R = buffer( rate, seconds ), rng = new Random( 18 );
		for ( const out of [ L, R ] ) {

			const n = out.length, fade = Math.floor( rate * 0.5 ), src = new Float32Array( n + fade );
			const f = [ new Resonator( rate, 620, 1.1 ), new Resonator( rate, 1150, 1.5 ), new Resonator( rate, 2400, 1.2 ) ];
			let slow = 0;
			for ( let i = 0; i < src.length; i ++ ) {

				if ( i % 900 === 0 ) slow += ( rng.range( - 1, 1 ) - slow ) * 0.3;
				const x = rng.range( - 1, 1 );
				src[ i ] = ( f[ 0 ].run( x ) + f[ 1 ].run( x ) * 0.8 + f[ 2 ].run( x ) * 0.3 ) * ( 1 + slow * 0.35 );

			}

			for ( let i = 0; i < n; i ++ ) out[ i ] = i < fade ? src[ i ] * i / fade + src[ n + i ] * ( 1 - i / fade ) : src[ i ];
			for ( let i = 0; i < 46; i ++ ) voice( out, rate, rng.range( 0, seconds ), rng.range( 0.5, 1.4 ), rng.range( 190, 420 ), rng.pick( VOWELS ), rng.range( 0.1, 0.35 ), rng, k => 1 + 0.25 * k );
			normalize( out, 0.8 );

		}

		return [ L, R ];

	},

	/** Rising yell after a score. */
	cheer( rate ) {

		const seconds = 2.6, L = buffer( rate, seconds ), R = buffer( rate, seconds ), rng = new Random( 19 );
		for ( let i = 0; i < 95; i ++ ) voice( rng.chance( 0.5 ) ? L : R, rate, rng.range( 0, 0.5 ), rng.range( 0.7, 1.9 ), rng.range( 170, 460 ), rng.pick( VOWELS.slice( 0, 4 ) ), rng.range( 0.3, 1 ), rng, k => 0.85 + 0.35 * Math.sin( Math.PI * k ) );
		addClaps( L, rate, rng, 60, 0.3, 2.3, 0.5 );
		addClaps( R, rate, rng, 60, 0.3, 2.3, 0.5 );
		return [ normalize( L, 0.85 ), normalize( R, 0.85 ) ];

	},

	groan( rate ) {

		const seconds = 1.7, L = buffer( rate, seconds ), R = buffer( rate, seconds ), rng = new Random( 20 );
		for ( let i = 0; i < 70; i ++ ) voice( rng.chance( 0.5 ) ? L : R, rate, rng.range( 0, 0.22 ), rng.range( 0.7, 1.4 ), rng.range( 105, 290 ), VOWELS[ rng.pick( [ 1, 4, 1 ] ) ], rng.range( 0.3, 1 ), rng, k => 1.12 - 0.36 * k );
		return [ normalize( L, 0.75 ), normalize( R, 0.75 ) ];

	},

	/** Two claps and a stomp, for crowds that want a stop. */
	chant( rate ) {

		const seconds = 1.6, L = buffer( rate, seconds ), R = buffer( rate, seconds ), rng = new Random( 21 );
		for ( const out of [ L, R ] ) {

			for ( const at of [ 0, 0.4 ] ) for ( let i = 0; i < 46; i ++ ) voice( out, rate, at + rng.range( 0, 0.03 ), 0.22, rng.range( 120, 300 ), VOWELS[ at ? 3 : 1 ], 0.3, rng, () => 1 );
			addClaps( out, rate, rng, 34, 0.8, 0.83, 1 );
			addClaps( out, rate, rng, 34, 1.2, 1.23, 1 );
			normalize( out, 0.8 );

		}

		return [ L, R ];

	},

	/** City air, distant traffic and a train for the street court. */
	city( rate ) {

		const seconds = 8, rng = new Random( 22 ), n = Math.ceil( rate * seconds ), fade = Math.floor( rate );
		return [ 0, 1 ].map( () => {

			const out = new Float32Array( n ), src = new Float32Array( n + fade );
			const low = new Resonator( rate, 95, 0.6 ), mid = new Resonator( rate, 420, 0.5 ), insects = new Resonator( rate, 4300, 9 );
			for ( let i = 0; i < src.length; i ++ ) {

				const t = i / rate, x = rng.range( - 1, 1 );
				const pass = 0.5 + 0.5 * Math.sin( TAU * t / 8 + 1 );
				src[ i ] = low.run( x ) * 1.3 + mid.run( x ) * 0.35 * pass + insects.run( x ) * 0.35 * ( 0.5 + 0.5 * Math.sign( Math.sin( TAU * 11 * t ) ) ) * ( 0.5 + 0.5 * Math.sin( TAU * 0.4 * t ) );

			}

			for ( let i = 0; i < n; i ++ ) out[ i ] = i < fade ? src[ i ] * i / fade + src[ n + i ] * ( 1 - i / fade ) : src[ i ];
			return normalize( out, 0.6 );

		} );

	}
};

function addClaps( out, rate, rng, count, from, to, amp ) {

	for ( let c = 0; c < count; c ++ ) {

		const at = Math.floor( rng.range( from, to ) * rate ), r = new Resonator( rate, rng.range( 900, 2100 ), 1.6 ), a = amp * rng.range( 0.4, 1 );
		for ( let i = 0; i < rate * 0.05 && at + i < out.length; i ++ ) out[ at + i ] += r.run( rng.range( - 1, 1 ) ) * Math.exp( - i / rate * 95 ) * a * 2.4;

	}

}

/** Exponentially decaying noise with early reflections for a room of a given size. */
export function roomImpulse( rate, seconds, brightness, seed = 30 ) {

	const rng = new Random( seed );
	return [ 0, 1 ].map( () => {

		const out = buffer( rate, seconds );
		let lp = 0;
		for ( let i = 0; i < out.length; i ++ ) {

			const t = i / out.length;
			lp += ( rng.range( - 1, 1 ) - lp ) * ( brightness * ( 1 - t * 0.7 ) );
			out[ i ] = lp * Math.pow( 1 - t, 3.2 ) * ( i < rate * 0.012 ? 0.15 : 1 );

		}

		for ( let k = 0; k < 7; k ++ ) out[ Math.floor( rng.range( 0.01, 0.09 ) * rate ) ] += rng.range( - 0.7, 0.7 );
		return normalize( out, 0.5 );

	} );

}

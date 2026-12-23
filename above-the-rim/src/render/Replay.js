import { clamp, clamp01, lerp, smooth } from '../core/math.js';
import { COURT, RIM } from '../sim/constants.js';
import { BONE_COUNT } from './athlete/Rig.js';

const POSE = BONE_COUNT * 7 + 3; // bones plus cloth sway
const BALL = 7;
const MAX_BALLS = 3;

export const REPLAY_CAMERAS = [ 'Orbit', 'Rim', 'Floor', 'Sideline', 'Free' ];

/** Ring buffer of finished poses. Replays play these back, nothing is simulated again. */
export class ReplayBuffer {

	constructor( players, seconds = 12 ) {

		this.players = players;
		this.stride = 2 + players * POSE + MAX_BALLS * BALL;
		this.capacity = Math.ceil( seconds * 60 );
		this.data = new Float32Array( this.stride * this.capacity );
		this.head = 0;
		this.count = 0;

	}

	clear() {

		this.head = this.count = 0;

	}

	/** Stores one frame. `balls` are { x, y, z, q }. */
	push( time, athletes, balls ) {

		if ( this.count > 0 && time - this.timeAt( this.count - 1 ) < 1 / 75 ) return;
		const d = this.data;
		let o = this.head * this.stride;
		d[ o ++ ] = time;
		d[ o ++ ] = Math.min( balls.length, MAX_BALLS );

		for ( const a of athletes ) {

			d.set( a.animator.pose, o );
			const s = a.animator.sway;
			d[ o + POSE - 3 ] = s.x;
			d[ o + POSE - 2 ] = s.y;
			d[ o + POSE - 1 ] = s.z;
			o += POSE;

		}

		for ( let i = 0; i < Math.min( balls.length, MAX_BALLS ); i ++ ) {

			const b = balls[ i ];
			d[ o ] = b.x;
			d[ o + 1 ] = b.y;
			d[ o + 2 ] = b.z;
			d[ o + 3 ] = b.q.x;
			d[ o + 4 ] = b.q.y;
			d[ o + 5 ] = b.q.z;
			d[ o + 6 ] = b.q.w;
			o += BALL;

		}

		this.head = ( this.head + 1 ) % this.capacity;
		this.count = Math.min( this.capacity, this.count + 1 );

	}

	row( i ) {

		return ( ( this.head - this.count + i + this.capacity ) % this.capacity ) * this.stride;

	}

	timeAt( i ) {

		return this.data[ this.row( clamp( i, 0, this.count - 1 ) ) ];

	}

	get start() {

		return this.count ? this.timeAt( 0 ) : 0;

	}

	get end() {

		return this.count ? this.timeAt( this.count - 1 ) : 0;

	}

	/** Interpolates a moment into `out` = { poses, sways, balls, ballCount }. */
	sample( time, out ) {

		let lo = 0, hi = this.count - 1;

		while ( hi - lo > 1 ) {

			const mid = lo + hi >> 1;
			if ( this.timeAt( mid ) <= time ) lo = mid;
			else hi = mid;

		}

		const d = this.data, a = this.row( lo ), b = this.row( hi );
		const span = d[ b ] - d[ a ], cut = span > 0.25;
		const k = span > 1e-5 && ! cut ? clamp01( ( time - d[ a ] ) / span ) : 0;
		let o = 2;

		for ( let p = 0; p < this.players; p ++ ) {

			const pose = out.poses[ p ];
			for ( let i = 0; i < BONE_COUNT; i ++ ) mix7( d, a + o + i * 7, b + o + i * 7, k, pose, i * 7 );
			const s = out.sways[ p ], q = o + POSE - 3;
			s.set( lerp( d[ a + q ], d[ b + q ], k ), lerp( d[ a + q + 1 ], d[ b + q + 1 ], k ), lerp( d[ a + q + 2 ], d[ b + q + 2 ], k ) );
			o += POSE;

		}

		out.ballCount = Math.min( d[ a + 1 ], d[ b + 1 ] );

		for ( let i = 0; i < out.ballCount; i ++ ) {

			mix7( d, a + o, b + o, k, out.balls[ i ], 0 );
			o += BALL;

		}

	}

}

/** Blends a position and a quaternion. */
function mix7( d, a, b, k, out, o ) {

	out[ o ] = lerp( d[ a ], d[ b ], k );
	out[ o + 1 ] = lerp( d[ a + 1 ], d[ b + 1 ], k );
	out[ o + 2 ] = lerp( d[ a + 2 ], d[ b + 2 ], k );
	const dot = d[ a + 3 ] * d[ b + 3 ] + d[ a + 4 ] * d[ b + 4 ] + d[ a + 5 ] * d[ b + 5 ] + d[ a + 6 ] * d[ b + 6 ];
	const s = dot < 0 ? - k : k, r = 1 - k;
	let x = d[ a + 3 ] * r + d[ b + 3 ] * s, y = d[ a + 4 ] * r + d[ b + 4 ] * s, z = d[ a + 5 ] * r + d[ b + 5 ] * s, w = d[ a + 6 ] * r + d[ b + 6 ] * s;
	const l = Math.hypot( x, y, z, w ) || 1;
	x /= l;
	y /= l;
	z /= l;
	w /= l;
	out[ o + 3 ] = x;
	out[ o + 4 ] = y;
	out[ o + 5 ] = z;
	out[ o + 6 ] = w;

}

/** Playback head with speed, scrubbing and a choice of cameras. */
export class ReplayPlayer {

	constructor( buffer ) {

		this.buffer = buffer;
		this.active = false;
		this.paused = false;
		this.time = 0;
		this.from = 0;
		this.to = 0;
		this.speed = 0.5;
		this.camera = 0;
		this.moment = 0; // time of the highlight, for the slow motion ramp
		this.subject = 0;
		this.side = 1;
		this.auto = true;
		this.orbit = 0;
		this.clock = 0;

		this.frame = {
			poses: Array.from( { length: buffer.players }, () => new Float32Array( BONE_COUNT * 7 ) ),
			sways: Array.from( { length: buffer.players }, () => ( { x: 0, y: 0, z: 0, set( x, y, z ) {

				this.x = x;
				this.y = y;
				this.z = z;

			} } ) ),
			balls: Array.from( { length: MAX_BALLS }, () => new Float32Array( 7 ) ),
			ballCount: 0
		};

	}

	/**
	 * @param {Object} o - { from, to, moment, subject, side, camera, auto }
	 * @return {boolean} False when there is nothing recorded.
	 */
	start( o ) {

		if ( this.buffer.count < 20 ) return false;
		this.from = clamp( o.from, this.buffer.start, this.buffer.end - 0.4 );
		this.to = clamp( o.to, this.from + 0.4, this.buffer.end );
		this.time = this.from;
		this.moment = o.moment === undefined ? this.to : o.moment;
		this.subject = o.subject || 0;
		this.side = o.side || 1;
		this.camera = o.camera || 0;
		this.auto = o.auto !== false;
		this.paused = false;
		this.speed = this.auto ? 0.55 : 0.5;
		this.clock = 0;
		this.orbit = 0;
		this.active = true;
		return true;

	}

	stop() {

		this.active = false;

	}

	seek( t ) {

		this.time = clamp( t, this.from, this.to );

	}

	/** Advances playback. Returns the amount of match time that passed. */
	step( dt ) {

		this.clock += dt;
		if ( this.paused ) return 0;
		let rate = this.speed;

		if ( this.auto ) {

			// Slowest around the highlight itself
			const d = Math.abs( this.time - this.moment );
			rate = lerp( 0.22, 0.75, smooth( clamp01( ( d - 0.12 ) / 0.9 ) ) );

		}

		const before = this.time;
		this.time = Math.min( this.to, this.time + dt * rate );
		if ( this.time >= this.to && this.auto ) this.active = false;
		else if ( this.time >= this.to ) this.paused = true;
		return this.time - before;

	}

	/** Aims the rig for the current camera. */
	aim( rig, dt, orbitYaw, orbitPitch, zoom ) {

		const f = this.frame, ball = f.balls[ 0 ], pose = f.poses[ this.subject ], s = this.side;
		const bx = ball[ 0 ], by = ball[ 1 ], bz = ball[ 2 ];
		const px = pose[ 0 ], py = pose[ 1 ], pz = pose[ 2 ];
		const mx = lerp( px, bx, 0.45 ), my = lerp( py, by, 0.45 ), mz = lerp( pz, bz, 0.45 );
		const k = this.clock < 0.05 ? 1 : 1 - Math.exp( - dt * 6 );

		switch ( REPLAY_CAMERAS[ this.camera ] ) {

			case 'Rim':
				rig.set( s * ( COURT.hoopX + 1.5 ), RIM.y + 1.15, 1.25, lerp( bx, px, 0.3 ), lerp( by, py + 0.4, 0.5 ), lerp( bz, pz, 0.3 ), 58, k );
				break;

			case 'Floor':
				rig.set( s * ( COURT.hoopX + 1.7 ), 0.42, 3.4 * ( pz > 0 ? 1 : - 1 ), mx, Math.max( 1.2, my + 0.2 ), mz, 50, k );
				break;

			case 'Sideline':
				rig.set( mx * 0.7 + s * 2, 2.1, 9.2, mx, my + 0.15, mz, 34, k );
				break;

			case 'Free': {

				const r = 6 * zoom, pitch = clamp( 0.3 + orbitPitch, 0.02, 1.45 ), yaw = orbitYaw - s * Math.PI / 2;
				rig.set( mx + Math.sin( yaw ) * Math.cos( pitch ) * r, my + Math.sin( pitch ) * r, mz + Math.cos( yaw ) * Math.cos( pitch ) * r, mx, my + 0.2, mz, 42, k );
				break;

			}

			default: {

				const a = this.clock * 0.28 + ( s > 0 ? - 0.4 : 0.4 ) + orbitYaw, r = 4.7 * zoom;
				rig.set( mx + Math.sin( a ) * r, 1.35 + my * 0.35 + orbitPitch * 3, mz + Math.cos( a ) * r, mx, my + 0.25, mz, 44, k );

			}

		}

		rig.apply( dt );

	}

}

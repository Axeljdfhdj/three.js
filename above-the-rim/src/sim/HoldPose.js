import { clamp01, lerp, smooth } from '../core/math.js';
import { BALL, COURT, RIM } from './constants.js';
import { SHOT_KINDS, shotStyle } from './ShotModel.js';
import { dribbleStyle } from './Moves.js';

// Where the ball is while a player controls it. The simulation owns this so
// steals and blocks test the real ball, and the renderer only has to bring the
// hands to it.

const _p = { x: 0, z: 0 };

/** Height of the ball through one dribble: phase 0 and 1 at the hand, 0.5 on the floor. */
export function dribbleHeight( phase, top ) {

	const s = Math.abs( 2 * phase - 1 );
	const r = BALL.radius;
	return r + ( top - r ) * ( 1 - ( 1 - s ) * ( 1 - s ) );

}

export function dribblePeriod( p ) {

	const base = p.speed > 4.5 ? 0.5 : p.speed > 2 ? 0.56 : 0.66;
	return base / dribbleStyle( p ).tempo * lerp( 1.06, 0.94, p.skill.handling );

}

export function dribbleTop( p ) {

	const k = p.stance ? 0.36 : p.speed > 4.5 ? 0.53 : 0.46;
	return p.profile.height * k * dribbleStyle( p ).height;

}

function put( p, side, forward, y, out ) {

	p.localToWorld( side, forward, _p );
	out.x = _p.x;
	out.y = y;
	out.z = _p.z;
	return out;

}

function dribblePosition( p, ball, out ) {

	const style = dribbleStyle( p );
	const a = p.action;
	const phase = ball.phase;
	const s = 1 - Math.abs( 2 * phase - 1 ); // 0 at hand, 1 at floor
	let side = p.hand * lerp( 0.34, 0.42, s ) * style.wide;
	let forward = lerp( 0.26, 0.4, s ) + Math.min( 0.35, p.speed * 0.045 );
	if ( p.stance ) forward *= 0.7;
	let y = dribbleHeight( phase, dribbleTop( p ) );

	if ( a && a.type === 'move' ) {

		const t = clamp01( a.t / a.duration );
		const from = a.fromHand;
		const low = p.profile.height * 0.34;
		y = dribbleHeight( clamp01( t * 1.05 ), low );
		const across = smooth( ( t - 0.12 ) / 0.76 );

		switch ( a.move ) {

			case 'crossover':
				side = from * lerp( 0.46, - 0.46, across ) * style.wide;
				forward = 0.42 + 0.12 * Math.sin( t * Math.PI );
				break;
			case 'between':
				side = from * lerp( 0.36, - 0.36, across );
				forward = 0.1 + 0.08 * Math.cos( t * Math.PI );
				break;
			case 'behind':
				side = from * lerp( 0.4, - 0.4, across );
				forward = 0.18 - 0.52 * Math.sin( t * Math.PI );
				y = dribbleHeight( clamp01( t * 1.05 ), p.profile.height * 0.42 );
				break;
			case 'spin':
				// The body turns around the ball, so it stays tucked close.
				side = from * lerp( 0.36, - 0.34, smooth( ( t - 0.45 ) / 0.55 ) );
				forward = 0.24;
				y = dribbleHeight( clamp01( t * 1.02 ), p.profile.height * 0.46 );
				break;
			case 'hesitation':
				y = lerp( p.profile.height * 0.5, dribbleHeight( clamp01( ( t - 0.5 ) * 2 ), p.profile.height * 0.46 ), t < 0.5 ? 0 : 1 );
				side = from * 0.4;
				break;
			default:
				side = from * 0.38;
				forward = 0.3;

		}

	}

	return put( p, side, forward, p.y + y, out );

}

function shotPosition( p, a, out ) {

	const h = p.profile.height, reach = p.body.reach;
	const style = shotStyle( p );
	const k = clamp01( a.t / a.ideal );
	const hand = p.strongHand;
	const hx = a.side * COURT.hoopX, hz = 0;

	switch ( a.kind ) {

		case 'dunk': {

			const lift = smooth( k );
			put( p, hand * lerp( 0.3, 0.05, lift ), lerp( 0.3, 0.12, smooth( k * 2 ) ), p.y + lerp( h * 0.5, reach + 0.12, lift ), out );
			// Bring the ball over the ring through the last part of the flight.
			const w = smooth( ( k - 0.72 ) / 0.28 );
			const d = Math.hypot( hx - out.x, hz - out.z );
			const f = d > 0.95 ? 0.95 / d : 1;
			out.x += ( hx - out.x ) * w * f;
			out.z += ( hz - out.z ) * w * f;
			out.y = lerp( out.y, Math.max( out.y, RIM.y + 0.24 ), w );
			return out;

		}

		case 'layup': {

			const lift = smooth( ( k - 0.25 ) / 0.75 );
			return put( p, hand * lerp( 0.2, a.finishSide * 0.26, lift ), lerp( 0.36, 0.42, lift ), p.y + lerp( h * 0.5, reach * 0.97, lift ), out );

		}

		case 'hook': {

			const ang = lerp( - 0.2, 1.35, smooth( k ) );
			return put( p, hand * Math.cos( ang ) * 0.62, 0.1, p.y + h * 0.62 + Math.sin( ang ) * ( reach - h * 0.62 ), out );

		}

		case 'floater':
			return put( p, hand * 0.14, lerp( 0.34, 0.36, k ), p.y + lerp( h * 0.52, reach * 0.93, smooth( k ) ), out );

		default: {

			// Dip, set point beside the forehead, then full extension.
			const setY = h * 0.98, top = reach * 0.97 * style.height;
			const y = k < 0.55 ? lerp( h * 0.46, setY, smooth( k / 0.55 ) ) : lerp( setY, top, smooth( ( k - 0.55 ) / 0.45 ) );
			const sideways = p.profile.shotStyle === 'slingshot' ? 0.24 : 0.09;
			const forward = k < 0.55 ? lerp( 0.34, 0.2, k / 0.55 ) : lerp( 0.2, 0.36, ( k - 0.55 ) / 0.45 );
			return put( p, hand * sideways, forward, p.y + y, out );

		}

	}

}

/** Writes the controlled ball centre into out. */
export function holdPosition( p, ball, out ) {

	const a = p.action, h = p.profile.height;

	if ( a ) {

		if ( a.type === 'shot' && ! a.released ) return shotPosition( p, a, out );

		if ( a.type === 'pump' ) {

			const k = Math.sin( clamp01( a.t / a.duration ) * Math.PI );
			return put( p, p.strongHand * 0.08, 0.3, p.y + lerp( h * 0.55, h * 0.95, k ), out );

		}

		if ( a.type === 'pass' ) {

			const k = clamp01( a.t / a.releaseAt );
			if ( a.style === 'lob' ) return put( p, 0, 0.25, p.y + lerp( h * 0.6, h * 1.08, k ), out );
			return put( p, a.lean * 0.18 * k, lerp( 0.26, 0.55, k ), p.y + h * lerp( 0.62, a.style === 'bounce' ? 0.52 : 0.68, k ), out );

		}

		if ( a.type === 'secure' ) {

			const k = smooth( a.t / a.duration );
			return put( p, 0, 0.26, p.y + lerp( a.fromHeight, h * 0.6, k ), out );

		}

	}

	if ( ball.dribbling ) return dribblePosition( p, ball, out );

	// Triple threat: tucked on the strong hip, away from the defender.
	return put( p, p.strongHand * 0.16, 0.3, p.y + h * ( p.stance ? 0.48 : 0.56 ), out );

}

/** Expected release height of a shot, for contests and AI. */
export function releaseHeight( p, kind ) {

	const spec = SHOT_KINDS[ kind ];
	return p.body.reach * 0.97 + Math.min( spec.jump, p.body.jump ) * 0.9;

}

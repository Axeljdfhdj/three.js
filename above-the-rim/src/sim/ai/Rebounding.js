import { clamp, lerp } from '../../core/math.js';
import { COURT, GRAVITY, RIM } from '../constants.js';
import { riseTime } from '../ShotModel.js';

const _land = { x: 0, z: 0, t: 0 };

/** When and where the ball falls to a height, from what can be seen right now. */
export function predictLanding( ball, height, out = _land ) {

	const b = ball.body;
	const dy = b.y - height;
	const disc = b.vy * b.vy + 2 * GRAVITY * dy;
	const t = disc > 0 ? Math.max( 0, ( b.vy + Math.sqrt( disc ) ) / GRAVITY ) : 0;
	out.x = b.x + b.vx * t;
	out.z = b.z + b.vz * t;
	out.t = t;
	return out;

}

/** Shots in the air and loose balls: chase, box out, or get back. */
export function chaseBall( brain, p, mind ) {

	const m = brain.match, ball = m.ball, shot = m.shot, it = p.intent;
	const inFlight = ball.state === 'shot' && shot && ! shot.touchedRim && ! shot.touchedBoard && ! shot.done;
	const side = shot ? shot.side : ball.body.x >= 0 ? 1 : - 1;
	const hx = side * COURT.hoopX;
	const skill = p.skill.rebounding;

	if ( ! mind.reb ) {

		// A first guess about where a miss would go: long shots rebound long.
		const spread = lerp( 1.5, 0.5, skill );
		mind.reb = { ex: m.rng.gauss() * spread, ez: m.rng.gauss() * spread };

	}

	let tx, tz, tt;

	if ( inFlight ) {

		const dx = hx - shot.x, dz = - shot.z, d = Math.hypot( dx, dz ) || 1;
		const carry = 0.5 + Math.min( 1.6, d * 0.2 );
		const sign = Math.abs( shot.z ) > 4 ? 0.8 : - 0.5;
		tx = clamp( hx + dx / d * carry * sign + mind.reb.ex, - COURT.halfLength + 0.4, COURT.halfLength - 0.4 );
		tz = dz / d * carry * sign + mind.reb.ez;
		tt = 1;

	} else {

		const l = predictLanding( ball, ball.body.y > 2.2 ? p.body.reach + p.body.jump * 0.55 : 1 );
		const noise = lerp( 0.35, 0.06, skill ) * Math.min( 1, l.t );
		tx = l.x + mind.reb.ex * noise;
		tz = l.z + mind.reb.ez * noise;
		tt = l.t;

	}

	const mine = Math.hypot( tx - p.x, tz - p.z ) - skill * 0.6;
	let rank = 0;

	for ( const q of brain.players ) {

		if ( q === p || q.outOfGame ) continue;
		if ( Math.hypot( tx - q.x, tz - q.z ) - q.skill.rebounding * 0.6 < mine ) rank ++;

	}

	const defending = m.offense !== p.team;
	const crashers = brain.players.length >= 4 ? defending ? 3 : 2 : brain.players.length;

	if ( ball.state === 'loose' && ball.body.y < 1.6 ? rank < 2 : rank < crashers ) {

		// Get a body between the opponent and the ball before going for it.
		if ( inFlight && defending ) {

			const man = brain.manFor( p );

			if ( man && Math.hypot( man.x - hx, man.z ) < 6 ) {

				const bx = tx - man.x, bz = tz - man.z, bd = Math.hypot( bx, bz ) || 1;
				const gap = p.body.radius + man.body.radius - 0.05;
				if ( bd > 0.9 ) {

					brain.moveTo( p, man.x + bx / bd * gap, man.z + bz / bd * gap, { ease: 0.4 } );
					it.stance = Math.hypot( man.x - p.x, man.z - p.z ) < 1.1;
					it.face = true;
					it.faceX = hx;
					it.faceZ = 0;
					return;

				}

			}

		}

		brain.moveTo( p, tx, tz, { sprint: Math.hypot( tx - p.x, tz - p.z ) > 1.2 || ball.state === 'loose', ease: 0.35 } );

		// Go up so that the top of the jump meets the ball.
		if ( ! inFlight && p.grounded && ! p.action && ball.body.y > p.body.reach * 0.9 ) {

			const close = Math.hypot( ball.body.x + ball.body.vx * tt - p.x, ball.body.z + ball.body.vz * tt - p.z );
			const need = riseTime( p.body.jump ) * 0.9 + 0.07;
			if ( close < 0.85 && Math.abs( tt - need ) < lerp( 0.16, 0.05, skill ) + 0.02 ) it.jump = true;

		}

		return;

	}

	if ( defending || ball.state === 'loose' && ball.body.y < RIM.y - 1 ) {

		// Box out the assigned man.
		const man = brain.manFor( p );
		if ( man && defending ) {

			const dx = hx - man.x, dz = - man.z, d = Math.hypot( dx, dz ) || 1;
			brain.moveTo( p, man.x + dx / d * 0.75, man.z + dz / d * 0.75, { ease: 0.5 } );
			it.stance = Math.hypot( man.x - p.x, man.z - p.z ) < 1.3;
			it.face = true;
			it.faceX = ball.body.x;
			it.faceZ = ball.body.z;
			return;

		}

	}

	// Offensive safety: someone always drops back in full-court games.
	if ( ! m.config.half ) brain.moveTo( p, side * 3.5, p.slot % 2 ? 2.2 : - 2.2, {} );
	else brain.moveTo( p, 6.2, p.slot % 2 ? 3 : - 3, {} );

}

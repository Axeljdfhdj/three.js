import { clamp, clamp01, lerp } from '../core/math.js';

// Player bodies are upright cylinders. Contact exchanges momentum by mass and
// strength, and a planted player is much harder to move than a running one.

function anchor( p ) {

	let k = p.body.mass * lerp( 0.8, 1.35, p.body.strength );
	if ( ! p.grounded ) return k * 0.55;
	if ( p.action && p.action.type === 'screen' ) return k * 5;
	if ( p.stance ) k *= 1.45;
	if ( p.setTime > 0.25 ) k *= 1.35;
	if ( p.action && p.action.type === 'stumble' ) k *= 0.5;
	return k;

}

/**
 * Separates overlapping players and applies contact impulses.
 *
 * @param {Array<Player>} players
 * @param {Function} onContact - Called with ( a, b, closingSpeed, nx, nz ); n points from a to b.
 */
export function resolveContacts( players, onContact ) {

	for ( let pass = 0; pass < 2; pass ++ ) {

		for ( let i = 0; i < players.length; i ++ ) {

			const a = players[ i ];
			if ( a.outOfGame ) continue;

			for ( let j = i + 1; j < players.length; j ++ ) {

				const b = players[ j ];
				if ( b.outOfGame ) continue;

				let dx = b.x - a.x, dz = b.z - a.z;
				const min = a.body.radius + b.body.radius;
				let d2 = dx * dx + dz * dz;
				if ( d2 >= min * min ) continue;
				if ( Math.abs( a.y - b.y ) > 1.2 ) continue;

				if ( d2 < 1e-6 ) {

					dx = 0.01 * ( i % 2 ? 1 : - 1 );
					dz = 0.01;
					d2 = dx * dx + dz * dz;

				}

				const d = Math.sqrt( d2 );
				const nx = dx / d, nz = dz / d;
				const wa = 1 / anchor( a ), wb = 1 / anchor( b );
				const total = wa + wb;
				// Soft correction so crowds under the rim settle instead of jittering.
				const push = ( min - d ) * 0.6;

				a.x -= nx * push * wa / total;
				a.z -= nz * push * wa / total;
				b.x += nx * push * wb / total;
				b.z += nz * push * wb / total;

				const closing = ( a.vx - b.vx ) * nx + ( a.vz - b.vz ) * nz;

				if ( closing > 0 ) {

					const impulse = closing * 0.92 / total;
					a.vx -= nx * impulse * wa;
					a.vz -= nz * impulse * wa;
					b.vx += nx * impulse * wb;
					b.vz += nz * impulse * wb;

				}

				if ( pass === 0 ) onContact( a, b, Math.max( 0, closing ), nx, nz );

			}

		}

	}

}

/**
 * How badly a collision knocks a player off balance ( 0 - 1 ).
 */
export function impactOn( victim, other, closing ) {

	const ratio = anchor( other ) / ( anchor( victim ) + anchor( other ) );
	return clamp01( ( closing - 2.2 ) / 5 ) * clamp( ratio * 1.6, 0, 1 );

}

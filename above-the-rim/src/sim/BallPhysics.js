import { BALL, BOARD, COURT, DT, BALL_SUBSTEPS, GRAVITY, RIM } from './constants.js';

// Rigid sphere with spin. Handles the floor, both backboards and both rims.
// The net is a drag volume under the rim: enough to slow and centre the ball.

const SUB_DT = DT / BALL_SUBSTEPS;

export function createBallBody() {

	return {
		x: 0, y: 1, z: 0,
		vx: 0, vy: 0, vz: 0,
		wx: 0, wy: 0, wz: 0
	};

}

/**
 * Resolves a contact with unit normal n (pointing at the ball). Friction acts on
 * the surface velocity of the ball, so spin and linear motion exchange energy the
 * way a hollow sphere does ( I = 2/3 m r^2 ).
 *
 * @param {Object} b - The ball body.
 * @param {number} nx
 * @param {number} ny
 * @param {number} nz
 * @param {number} restitution
 * @param {number} friction
 * @return {number} The impact speed along the normal, or 0 when separating.
 */
export function resolveContact( b, nx, ny, nz, restitution, friction ) {

	const vn = b.vx * nx + b.vy * ny + b.vz * nz;
	if ( vn >= 0 ) return 0;

	const impact = - vn;
	const e = impact < 0.35 ? 0 : restitution;
	const jn = ( 1 + e ) * impact;

	b.vx += nx * jn;
	b.vy += ny * jn;
	b.vz += nz * jn;

	// Velocity of the surface point: v + w x ( -r n )
	const r = BALL.radius;
	const rx = - r * nx, ry = - r * ny, rz = - r * nz;
	let sx = b.vx + ( b.wy * rz - b.wz * ry );
	let sy = b.vy + ( b.wz * rx - b.wx * rz );
	let sz = b.vz + ( b.wx * ry - b.wy * rx );
	const sn = sx * nx + sy * ny + sz * nz;
	sx -= nx * sn;
	sy -= ny * sn;
	sz -= nz * sn;

	const slip = Math.hypot( sx, sy, sz );

	if ( slip > 1e-6 ) {

		// 1 / m + r^2 / I = 2.5 / m for a hollow sphere.
		const j = Math.min( friction * jn, slip / 2.5 );
		const tx = - sx / slip * j, ty = - sy / slip * j, tz = - sz / slip * j;
		b.vx += tx;
		b.vy += ty;
		b.vz += tz;
		const k = 1.5 / ( r * r );
		b.wx += k * ( ry * tz - rz * ty );
		b.wy += k * ( rz * tx - rx * tz );
		b.wz += k * ( rx * ty - ry * tx );

	}

	return impact;

}

function integrate( b, dt ) {

	const speed = Math.hypot( b.vx, b.vy, b.vz );
	const drag = BALL.drag * speed;
	const m = BALL.magnus;
	const ax = - drag * b.vx + m * ( b.wy * b.vz - b.wz * b.vy );
	const ay = - GRAVITY - drag * b.vy + m * ( b.wz * b.vx - b.wx * b.vz );
	const az = - drag * b.vz + m * ( b.wx * b.vy - b.wy * b.vx );

	b.x += b.vx * dt + 0.5 * ax * dt * dt;
	b.y += b.vy * dt + 0.5 * ay * dt * dt;
	b.z += b.vz * dt + 0.5 * az * dt * dt;
	b.vx += ax * dt;
	b.vy += ay * dt;
	b.vz += az * dt;

	if ( speed > BALL.maxSpeed ) {

		const k = BALL.maxSpeed / speed;
		b.vx *= k;
		b.vy *= k;
		b.vz *= k;

	}

}

function collideFloor( b, hits ) {

	if ( b.y >= BALL.radius ) return;
	b.y = BALL.radius;
	const impact = resolveContact( b, 0, 1, 0, BALL.restitutionFloor, BALL.frictionFloor );
	if ( impact > 0.35 ) hits.push( { type: 'floor', speed: impact } );
	else {

		// Rolling resistance once the ball has settled.
		b.vx *= 0.9985;
		b.vz *= 0.9985;

	}

}

function collideBoard( b, side, hits ) {

	const cx = side * ( BOARD.x + BOARD.depth / 2 );
	const cy = ( BOARD.bottom + BOARD.top ) / 2;
	const hx = BOARD.depth / 2, hy = ( BOARD.top - BOARD.bottom ) / 2, hz = BOARD.halfWidth;
	const lx = b.x - cx, ly = b.y - cy, lz = b.z;

	if ( Math.abs( lx ) > hx + BALL.radius || Math.abs( ly ) > hy + BALL.radius || Math.abs( lz ) > hz + BALL.radius ) return;

	const px = Math.max( - hx, Math.min( hx, lx ) );
	const py = Math.max( - hy, Math.min( hy, ly ) );
	const pz = Math.max( - hz, Math.min( hz, lz ) );
	let nx = lx - px, ny = ly - py, nz = lz - pz;
	let d = Math.hypot( nx, ny, nz );

	if ( d >= BALL.radius ) return;

	if ( d < 1e-6 ) {

		// Centre inside the slab: push out through the nearer face.
		nx = lx >= 0 ? 1 : - 1;
		ny = 0;
		nz = 0;
		d = - ( hx - Math.abs( lx ) );

	} else {

		nx /= d;
		ny /= d;
		nz /= d;

	}

	const push = BALL.radius - d;
	b.x += nx * push;
	b.y += ny * push;
	b.z += nz * push;
	const impact = resolveContact( b, nx, ny, nz, BALL.restitutionBoard, BALL.frictionBoard );
	// The top edge is only five centimetres wide: tip a balanced ball towards the court.
	if ( ny > 0.9 ) b.vx -= side * 0.03;
	if ( impact > 0.2 ) hits.push( { type: 'board', speed: impact, side } );

}

function collideRim( b, side, hits ) {

	const cx = side * COURT.hoopX;
	const dx = b.x - cx, dy = b.y - RIM.y, dz = b.z;
	const reach = RIM.radius + RIM.tube + BALL.radius;
	if ( Math.abs( dy ) > RIM.tube + BALL.radius || dx * dx + dz * dz > reach * reach ) return;

	const radial = Math.hypot( dx, dz );
	const ux = radial > 1e-6 ? dx / radial : 1;
	const uz = radial > 1e-6 ? dz / radial : 0;

	// Nearest point on the ring's centre line.
	let nx = dx - ux * RIM.radius, ny = dy, nz = dz - uz * RIM.radius;
	const d = Math.hypot( nx, ny, nz );
	const min = BALL.radius + RIM.tube;

	if ( d < min && d > 1e-6 ) {

		nx /= d;
		ny /= d;
		nz /= d;
		b.x += nx * ( min - d );
		b.y += ny * ( min - d );
		b.z += nz * ( min - d );
		const impact = resolveContact( b, nx, ny, nz, BALL.restitutionRim, BALL.frictionRim );
		if ( impact > 0.12 ) hits.push( { type: 'rim', speed: impact, side } );

	}

	// Steel plate that joins the ring to the backboard.
	const plate = side * dx;
	if ( plate > RIM.radius && Math.abs( dz ) < 0.07 && Math.abs( dy ) < BALL.radius ) {

		const ny2 = dy >= 0 ? 1 : - 1;
		b.y = RIM.y + ny2 * BALL.radius;
		const impact = resolveContact( b, 0, ny2, 0, 0.45, BALL.frictionRim );
		// Gravity alone could balance the ball on the plate, so nudge it off.
		b.vx -= side * 0.03;
		if ( impact > 0.2 ) hits.push( { type: 'rim', speed: impact, side } );

	}

}

function applyNet( b, side, dt ) {

	const dx = b.x - side * COURT.hoopX, dz = b.z;
	const depth = RIM.y - b.y;
	if ( depth < 0.02 || depth > RIM.netDepth ) return false;
	const radial = Math.hypot( dx, dz );
	if ( radial > RIM.radius ) return false;

	const k = Math.exp( - 9 * dt );
	b.vx = b.vx * k - dx * 14 * dt;
	b.vz = b.vz * k - dz * 14 * dt;
	if ( b.vy < - 2.4 ) b.vy = - 2.4 + ( b.vy + 2.4 ) * Math.exp( - 16 * dt );
	b.wx *= k;
	b.wy *= k;
	b.wz *= k;
	return true;

}

/**
 * Advances the free ball by one fixed simulation step.
 *
 * @param {Object} b - The ball body.
 * @param {Array} hits - Receives contact and basket events.
 * @param {number} [substeps]
 */
export function stepBall( b, hits, substeps = BALL_SUBSTEPS ) {

	for ( let i = 0; i < substeps; i ++ ) {

		const prevY = b.y;
		integrate( b, SUB_DT );
		collideFloor( b, hits );

		const side = b.x >= 0 ? 1 : - 1;

		if ( Math.abs( b.x ) > COURT.hoopX - 0.6 && b.y > 2.4 && b.y < 4.3 ) {

			collideBoard( b, side, hits );
			collideRim( b, side, hits );
			applyNet( b, side, SUB_DT );

			// The ball counts once its centre is below the ring, inside the opening.
			const line = RIM.y - 0.09;
			if ( prevY > line && b.y <= line && b.vy < 0 ) {

				if ( Math.hypot( b.x - side * COURT.hoopX, b.z ) < 0.17 ) hits.push( { type: 'basket', side, speed: - b.vy } );

			}

		}

	}

	b.wx *= 0.9992;
	b.wy *= 0.9992;
	b.wz *= 0.9992;

}

const _probe = createBallBody();

/** Horizontal carry of a launch when it falls back through targetY, ignoring collisions. */
function carry( p, dirX, dirZ, vh, vy, spin, targetY ) {

	const b = _probe;
	b.x = p.x;
	b.y = p.y;
	b.z = p.z;
	b.vx = dirX * vh;
	b.vy = vy;
	b.vz = dirZ * vh;
	b.wx = - dirZ * spin;
	b.wy = 0;
	b.wz = dirX * spin;

	for ( let i = 0; i < 960; i ++ ) {

		const py = b.y, px = b.x, pz = b.z;
		integrate( b, SUB_DT );

		if ( b.vy < 0 && b.y <= targetY ) {

			const t = ( py - targetY ) / Math.max( 1e-6, py - b.y );
			const x = px + ( b.x - px ) * t, z = pz + ( b.z - pz ) * t;
			return { along: ( x - p.x ) * dirX + ( z - p.z ) * dirZ, across: - ( x - p.x ) * dirZ + ( z - p.z ) * dirX, time: ( i + t ) * SUB_DT };

		}

	}

	return { along: 0, across: 0, time: 4 };

}

/**
 * Finds the launch velocity that carries the ball from p to the target, falling.
 *
 * @param {Object} p - Release point.
 * @param {Object} target - Point the ball should pass through on the way down.
 * @param {number} angle - Launch elevation in radians.
 * @param {number} spin - Backspin in rad/s.
 * @return {Object} Velocity, spin and flight time.
 */
export function solveLaunch( p, target, angle, spin = 0 ) {

	const dx = target.x - p.x, dz = target.z - p.z;
	const d = Math.max( 0.05, Math.hypot( dx, dz ) );
	const h = target.y - p.y;
	const dirX = dx / d, dirZ = dz / d;

	// The arc must clear the target height with some room to fall.
	const minAngle = Math.atan2( h, d ) + 0.16;
	angle = Math.min( 1.48, Math.max( angle, minAngle ) );

	const c = Math.cos( angle ), s = Math.sin( angle );
	let v = Math.sqrt( GRAVITY * d * d / ( 2 * c * Math.max( 0.02, d * s - h * c ) ) );
	let time = 1;

	// Correct the vacuum solution for drag and lift against the real integrator.
	for ( let i = 0; i < 6; i ++ ) {

		const r = carry( p, dirX, dirZ, v * c, v * s, spin, target.y );
		time = r.time;
		const error = d - r.along;
		if ( Math.abs( error ) < 0.002 ) break;
		const probe = carry( p, dirX, dirZ, ( v + 0.05 ) * c, ( v + 0.05 ) * s, spin, target.y );
		const slope = ( probe.along - r.along ) / 0.05;
		v += slope > 0.02 ? Math.max( - 1.2, Math.min( 1.2, error / slope ) ) : 0.25;

	}

	return {
		vx: dirX * v * c, vy: v * s, vz: dirZ * v * c,
		wx: - dirZ * spin, wy: 0, wz: dirX * spin,
		time
	};

}

/** Launch for a chosen flight time: used for passes and tosses. */
export function solveTimed( p, target, time ) {

	const t = Math.max( 0.08, time );
	const dragFix = 1 + BALL.drag * Math.hypot( target.x - p.x, target.z - p.z ) * 0.5;
	return {
		vx: ( target.x - p.x ) / t * dragFix,
		vy: ( target.y - p.y ) / t + 0.5 * GRAVITY * t,
		vz: ( target.z - p.z ) / t * dragFix
	};

}

const _bank = createBallBody();

/** Runs a launch with collisions and reports the rim-plane miss vector. */
export function simulateShot( p, launch, side, maxTime = 2.5 ) {

	const b = Object.assign( _bank, p, launch );
	const hits = [];
	const steps = Math.ceil( maxTime / DT );
	let touchedBoard = false, touchedRim = false;

	for ( let i = 0; i < steps; i ++ ) {

		const py = b.y, px = b.x, pz = b.z;
		hits.length = 0;
		stepBall( b, hits );

		for ( const h of hits ) {

			if ( h.type === 'basket' ) return { made: true, touchedBoard, touchedRim, time: i * DT, ex: 0, ez: 0 };
			if ( h.type === 'board' ) touchedBoard = true;
			if ( h.type === 'rim' ) touchedRim = true;

		}

		if ( b.vy < 0 && b.y < RIM.y + 0.14 && py >= RIM.y + 0.14 && ! touchedRim ) {

			const t = ( py - RIM.y - 0.14 ) / Math.max( 1e-6, py - b.y );
			b.missX = px + ( b.x - px ) * t - side * COURT.hoopX;
			b.missZ = pz + ( b.z - pz ) * t;

		}

		if ( b.y < 1.8 && b.vy < 0 ) break;

	}

	return { made: false, touchedBoard, touchedRim, time: maxTime, ex: b.missX || 0, ez: b.missZ || 0 };

}

/**
 * Solves a glass shot by correcting an aim point on the backboard until the
 * simulated rebound drops through. Returns null when no clean bank exists.
 */
export function solveBank( p, side, angle, spin = 0 ) {

	const target = { x: side * ( BOARD.x - BALL.radius ), y: 3.42, z: p.z * 0.16 };
	let best = null;

	for ( let i = 0; i < 7; i ++ ) {

		const launch = solveLaunch( p, target, angle, spin );
		const result = simulateShot( p, launch, side, 2 );
		if ( result.made && result.touchedBoard ) {

			best = launch;
			if ( ! result.touchedRim ) return best;

		}

		if ( ! result.touchedBoard ) return best;
		target.y += result.ex * side * 0.6;
		target.z -= result.ez * 0.55;
		target.y = Math.min( 3.8, Math.max( 3.2, target.y ) );

	}

	return best;

}

import test from 'node:test';
import assert from 'node:assert/strict';
import { BALL, BOARD, COURT, DT, GRAVITY, RIM } from '../src/sim/constants.js';
import { createBallBody, simulateShot, solveBank, solveLaunch, solveTimed, stepBall } from '../src/sim/BallPhysics.js';
import { Random } from '../src/core/math.js';

const energy = b => 0.5 * ( b.vx ** 2 + b.vy ** 2 + b.vz ** 2 ) + ( BALL.radius ** 2 / 3 ) * ( b.wx ** 2 + b.wy ** 2 + b.wz ** 2 ) + GRAVITY * b.y;

test( 'a dropped ball rebounds to a regulation height', () => {

	const b = createBallBody();
	b.y = 1.8;
	let top = 0, bounced = false;
	const hits = [];
	for ( let i = 0; i < 90; i ++ ) {

		stepBall( b, hits );
		if ( hits.length ) bounced = true;
		if ( bounced ) top = Math.max( top, b.y );

	}

	// Regulation: 1.035 m to 1.085 m to the bottom, allow a small margin.
	const bottom = top - BALL.radius;
	assert.ok( bottom > 0.95 && bottom < 1.2, `rebound ${ bottom }` );

} );

test( 'contacts never add energy', () => {

	const rng = new Random( 5 );
	for ( let k = 0; k < 300; k ++ ) {

		const b = createBallBody();
		b.x = COURT.hoopX + rng.range( - 0.6, 0.5 );
		b.y = rng.range( 3.2, 4 );
		b.z = rng.range( - 0.6, 0.6 );
		b.vx = rng.range( - 5, 5 );
		b.vy = rng.range( - 7, 2 );
		b.vz = rng.range( - 5, 5 );
		b.wx = rng.range( - 20, 20 );
		b.wz = rng.range( - 20, 20 );
		let e = energy( b );
		for ( let i = 0; i < 150; i ++ ) {

			stepBall( b, [] );
			const n = energy( b );
			assert.ok( n < e + 0.35, `energy rose from ${ e } to ${ n }` );
			e = n;

		}

	}

} );

test( 'the ball never tunnels through the floor or the glass', () => {

	const rng = new Random( 9 );
	for ( let k = 0; k < 400; k ++ ) {

		const b = createBallBody();
		b.x = BOARD.x - rng.range( 0.4, 3 );
		b.y = rng.range( 3.1, 3.7 );
		b.z = rng.range( - 0.6, 0.6 );
		b.vx = rng.range( 8, 22 );
		b.vy = rng.range( - 2, 2 );
		for ( let i = 0; i < 40; i ++ ) {

			stepBall( b, [] );
			assert.ok( b.y >= BALL.radius - 1e-6 );
			if ( b.y > BOARD.bottom && b.y < BOARD.top && Math.abs( b.z ) < BOARD.halfWidth ) assert.ok( b.x < BOARD.x + BOARD.depth, `through the glass at ${ b.x }` );

		}

	}

} );

test( 'the ball never comes to rest on the rim, plate or board', () => {

	const rng = new Random( 21 );
	for ( let k = 0; k < 500; k ++ ) {

		const b = createBallBody();
		b.x = COURT.hoopX + rng.range( - 0.4, 0.55 );
		b.z = rng.range( - 0.4, 0.4 );
		b.y = rng.range( 3.2, 4.3 );
		let t = 0;
		while ( b.y > 2.6 && t < 8 ) {

			stepBall( b, [] );
			t += DT;

		}

		assert.ok( t < 8, `stuck at ${ b.x.toFixed( 3 ) }, ${ b.y.toFixed( 3 ) }, ${ b.z.toFixed( 3 ) }` );

	}

} );

test( 'backspin checks the ball up after a bounce and topspin runs it on', () => {

	const go = spin => {

		const b = createBallBody();
		Object.assign( b, { y: 1.5, vx: 4, wz: spin } );
		for ( let i = 0; i < 45; i ++ ) stepBall( b, [] );
		return b.vx;

	};

	assert.ok( go( 25 ) < go( 0 ) );
	assert.ok( go( 0 ) < go( - 45 ) );

} );

test( 'solved launches swish from everywhere on the floor, at both hoops', () => {

	for ( const side of [ 1, - 1 ] ) for ( let u = 1.5; u < 11; u += 0.8 ) for ( let w = - 6.5; w <= 6.5; w += 1.3 ) {

		const p = { x: side * ( COURT.hoopX - u ), y: 2.4, z: w };
		const angle = 0.92 + Math.max( 0, 4.5 - Math.hypot( u, w ) ) * 0.04;
		const launch = solveLaunch( p, { x: side * COURT.hoopX, y: RIM.y, z: 0 }, angle, 15 );
		const r = simulateShot( p, launch, side );
		assert.ok( r.made && ! r.touchedRim, `missed from u=${ u } w=${ w }` );

	}

} );

test( 'glass shots are solved off the real backboard', () => {

	let found = 0, tried = 0;
	for ( let u = 0.4; u < 2.4; u += 0.4 ) for ( const w of [ - 1.8, - 1.2, - 0.7, 0.7, 1.2, 1.8 ] ) {

		tried ++;
		const p = { x: COURT.hoopX - u, y: 2.7, z: w };
		const launch = solveBank( p, 1, 1.12, 0 );
		if ( launch ) {

			found ++;
			assert.ok( simulateShot( p, launch, 1 ).touchedBoard );

		}

	}

	assert.ok( found / tried > 0.7, `${ found } of ${ tried }` );

} );

test( 'timed throws arrive on schedule', () => {

	const b = createBallBody();
	Object.assign( b, { x: 0, y: 1.4, z: 0 } );
	const target = { x: 6, y: 1.4, z: 3 };
	Object.assign( b, solveTimed( b, target, 0.6 ) );
	for ( let i = 0; i < 36; i ++ ) stepBall( b, [] );
	assert.ok( Math.hypot( b.x - target.x, b.y - target.y, b.z - target.z ) < 0.25 );

} );

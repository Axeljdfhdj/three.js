import test from 'node:test';
import assert from 'node:assert/strict';
import { Random } from '../src/core/math.js';
import { COURT, isThree } from '../src/sim/constants.js';
import { Player } from '../src/sim/Player.js';
import { SHOT_KINDS, canDunk, perfectWindow, planRelease, selectShot } from '../src/sim/ShotModel.js';
import { simulateShot } from '../src/sim/BallPhysics.js';
import { hero } from './helpers.js';

/** Make rate through the full physics for a given set-up. */
function rate( o, n = 500 ) {

	const p = new Player( o.profile || hero( { attrs: { ...hero().attrs, shooting: o.shooting || 75, finishing: 75 } } ), 0, 0 );
	if ( o.stamina !== undefined ) p.stamina = o.stamina;
	const rng = new Random( 77 );
	let made = 0;

	for ( let i = 0; i < n; i ++ ) {

		const a = rng.range( - 1.1, 1.1 );
		const from = { x: COURT.hoopX - Math.cos( a ) * o.d, y: 2.45, z: Math.sin( a ) * o.d };
		const timing = o.random ? rng.gauss() * 0.09 : o.timing || 0;
		const plan = planRelease( { player: p, kind: o.kind || 'jumper', from, side: 1, timing, contest: o.contest || 0, speed: o.speed || 0, leniency: 1, rng } );
		if ( simulateShot( from, plan.launch, 1 ).made ) made ++;

	}

	return made / n;

}

test( 'release timing decides open shots', () => {

	const perfect = rate( { d: 5 } ), late = rate( { d: 5, timing: 0.12 } ), awful = rate( { d: 5, timing: - 0.24 } );
	assert.ok( perfect > 0.9, `perfect ${ perfect }` );
	assert.ok( late < perfect - 0.35, `late ${ late }` );
	assert.ok( awful < 0.15, `awful ${ awful }` );

} );

test( 'distance, pressure, movement, fatigue and skill all matter', () => {

	const base = rate( { d: 5, random: true } );
	assert.ok( rate( { d: 7.2, random: true } ) < base - 0.05, 'distance' );
	assert.ok( rate( { d: 10.5, random: true } ) < 0.25, 'heave' );
	assert.ok( rate( { d: 5, random: true, contest: 0.9 } ) < base - 0.12, 'contest' );
	assert.ok( rate( { d: 5, random: true, speed: 6 } ) < base - 0.04, 'movement' );
	assert.ok( rate( { d: 5, random: true, stamina: 0 } ) < base - 0.06, 'fatigue' );
	assert.ok( rate( { d: 5, random: true, shooting: 95 } ) > rate( { d: 5, random: true, shooting: 45 } ) + 0.15, 'skill' );

} );

test( 'better shooters get a wider window and a hand in the face shrinks it', () => {

	const good = new Player( hero( { attrs: { ...hero().attrs, shooting: 95 } } ), 0, 0 );
	const poor = new Player( hero( { attrs: { ...hero().attrs, shooting: 40 } } ), 0, 0 );
	assert.ok( perfectWindow( good, 'jumper', 5, 0 ) > perfectWindow( poor, 'jumper', 5, 0 ) );
	assert.ok( perfectWindow( good, 'jumper', 5, 0.9 ) < perfectWindow( good, 'jumper', 5, 0 ) );

} );

test( 'shot selection follows position, speed, stance and stick', () => {

	const p = new Player( hero( { height: 2.03, wingspan: 2.12, position: 'SF' } ), 0, 0 );
	p.body.jump = 0.95;
	const at = ( d, vx, opts = {} ) => {

		p.place( COURT.hoopX - d, 0 );
		p.vx = vx;
		p.stance = !! opts.stance;
		p.intent.sprint = !! opts.sprint;
		p.intent.mx = opts.mx || 0;
		return selectShot( p, 1 );

	};

	assert.ok( canDunk( p ) );
	assert.equal( at( 6.5, 0 ), 'jumper' );
	assert.equal( at( 4, 0, { mx: - 1 } ), 'fade' );
	assert.equal( at( 4.6, 4, { mx: 1 } ), 'floater' );
	assert.equal( at( 2.4, 4, { mx: 1 } ), 'layup' );
	assert.equal( at( 2.6, 5, { mx: 1, sprint: true } ), 'dunk' );
	assert.equal( at( 3, 0, { stance: true } ), 'hook' );

} );

test( 'three-point line includes the short corner', () => {

	assert.ok( isThree( 1, COURT.hoopX, 6.7 ) );
	assert.ok( ! isThree( 1, COURT.hoopX, 6.4 ) );
	assert.ok( isThree( 1, COURT.hoopX - 6.8, 0 ) );
	assert.ok( ! isThree( 1, COURT.hoopX - 6.6, 0 ) );
	assert.ok( isThree( - 1, - COURT.hoopX + 6.8, 0 ) );

} );

test( 'every shot kind can score', () => {

	for ( const kind of Object.keys( SHOT_KINDS ) ) {

		if ( kind === 'dunk' ) continue;
		const d = { layup: 0.9, hook: 2.2, floater: 3.2, freethrow: 4.2, fade: 4.5, stepback: 6.9, jumper: 5 }[ kind ];
		assert.ok( rate( { d, kind }, 200 ) > 0.75, kind );

	}

} );

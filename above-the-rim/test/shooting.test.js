import test from 'node:test';
import assert from 'node:assert/strict';
import { Random } from '../src/core/math.js';
import { COURT, isThree } from '../src/sim/constants.js';
import { Player } from '../src/sim/Player.js';
import { SHOT_KINDS, canDunk, perfectWindow, planRelease, selectShot } from '../src/sim/ShotModel.js';
import { simulateShot } from '../src/sim/BallPhysics.js';
import { Match } from '../src/sim/Match.js';
import { practiceConfig } from '../src/sim/Modes.js';
import { TEAMS } from '../src/sim/Teams.js';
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

/** Plays one open shot through the ordinary controls and reports how it went. */
function attempt( m, from, noise, drive ) {

	const p = m.user;
	m.deadBall();
	p.stamina = 1;
	p.place( from.x, from.z, Math.atan2( COURT.hoopX - from.x, - from.z ) );
	m.rules.giveNow( p );
	let release = null, kind = '', result = null;

	for ( let i = 0; i < 480 && result === null; i ++ ) {

		const it = p.intent, dx = COURT.hoopX - p.x, dz = - p.z, d = Math.hypot( dx, dz ), a = p.action;
		Object.assign( it, { autoRelease: false, mx: 0, mz: 0, shoot: false, sprint: false, stance: !! from.stance } );

		if ( a && a.type === 'shot' ) {

			if ( release === null ) {

				release = a.ideal + noise;
				kind = a.kind;

			}

			it.shoot = a.t < release;

		} else if ( m.ball.holder === p && release === null ) {

			const push = drive.push || 0;
			it.mx = dx / d * push;
			it.mz = dz / d * push;
			if ( i > 20 && d < drive.at ) it.shoot = ! p.prevIntent.shoot;

		}

		m.step();

		for ( const e of m.events ) {

			if ( e.type === 'basket' ) result = true;
			if ( e.type === 'miss' ) result = false;

		}

		m.events.length = 0;

	}

	return { kind, made: result === true };

}

test( 'open shots played through the controls go in when timed well', () => {

	const cases = {
		layup: [ { x: 6, z: 0.8 }, { push: 1, at: 2.6 }, 0.9 ],
		'layup from the baseline': [ { x: 10.6, z: 6 }, { push: 1, at: 2.6 }, 0.85 ],
		'layup from under the basket': [ { x: 11.7, z: 0.4 }, { at: 9 }, 0.85 ],
		'layup from behind the glass': [ { x: 13.1, z: 1.2 }, { at: 9 }, 0.7 ],
		floater: [ { x: 5, z: 1.5 }, { push: 1, at: 5 }, 0.7 ],
		hook: [ { x: 9.4, z: 1.5, stance: true }, { at: 9 }, 0.7 ],
		fade: [ { x: 7.4, z: 1.5 }, { push: - 1, at: 9 }, 0.6 ],
		jumper: [ { x: 7, z: - 2 }, { at: 9 }, 0.75 ],
		'jumper from three': [ { x: 5.2, z: 1 }, { at: 9 }, 0.6 ]
	};

	for ( const name in cases ) {

		const [ from, drive, least ] = cases[ name ];
		const good = hero( { attrs: { ...hero().attrs, shooting: 82, finishing: 82, vertical: 45 } } );
		const m = new Match( practiceConfig( { hero: good, team: TEAMS[ 18 ], seed: 6 } ) );
		let perfect = 0, late = 0;

		for ( let i = 0; i < 30; i ++ ) {

			const shot = attempt( m, from, 0, drive );
			assert.equal( shot.kind, name.split( ' ' )[ 0 ], name );
			if ( shot.made ) perfect ++;
			if ( attempt( m, from, 0.13, drive ).made ) late ++;

		}

		assert.ok( perfect / 30 >= least, `${ name }: ${ perfect } of 30 with perfect timing` );
		// An open layup forgives a slow hand, everything else does not.
		assert.ok( name.startsWith( 'layup' ) ? late <= perfect : late < perfect * 0.7, `${ name }: late releases do worse, ${ late } against ${ perfect }` );

	}

} );

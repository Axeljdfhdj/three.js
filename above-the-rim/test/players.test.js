import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTRIBUTES, attributeCaps, deriveBody, overall, startingAttributes, upgradeCost } from '../src/sim/Attributes.js';
import { Player } from '../src/sim/Player.js';
import { resolveContacts } from '../src/sim/Contact.js';
import { hero } from './helpers.js';

const step = ( p, n ) => {

	for ( let i = 0; i < n; i ++ ) {

		p.tickTimers( false );
		p.locomote( false, null );
		p.integrate();

	}

};

test( 'every build trades strengths for weaknesses', () => {

	const small = attributeCaps( { height: 1.78, wingspan: 1.84, body: 'slim', position: 'PG' } );
	const big = attributeCaps( { height: 2.2, wingspan: 2.35, body: 'power', position: 'C' } );
	for ( const a of [ 'speed', 'handling', 'passing', 'shooting' ] ) assert.ok( small[ a ] > big[ a ] + 8, a );
	for ( const a of [ 'strength', 'rebounding', 'finishing' ] ) assert.ok( big[ a ] > small[ a ] + 8, a );

	for ( const position of [ 'PG', 'SG', 'SF', 'PF', 'C' ] ) for ( const body of [ 'slim', 'athletic', 'power' ] ) {

		const height = { PG: 1.85, SG: 1.93, SF: 2.02, PF: 2.07, C: 2.14 }[ position ];
		const caps = attributeCaps( { height, wingspan: height * 1.04, body, position } );
		const maxed = ATTRIBUTES.filter( a => caps[ a ] >= 97 ).length;
		assert.ok( maxed <= 4, `${ position } ${ body } maxes ${ maxed }` );
		assert.ok( Math.min( ...ATTRIBUTES.map( a => caps[ a ] ) ) < 86, `${ position } ${ body } has no weakness` );

	}

} );

test( 'longer arms help defense and hurt shooting', () => {

	const a = attributeCaps( { height: 2, wingspan: 2, body: 'athletic', position: 'SF' } );
	const b = attributeCaps( { height: 2, wingspan: 2.2, body: 'athletic', position: 'SF' } );
	assert.ok( b.defense > a.defense && b.shooting < a.shooting );
	const da = deriveBody( hero( { wingspan: 1.96 } ) ), db = deriveBody( hero( { wingspan: 2.14 } ) );
	assert.ok( db.reach > da.reach );

} );

test( 'upgrades get more expensive and overall follows position', () => {

	assert.ok( upgradeCost( 50 ) < upgradeCost( 75 ) && upgradeCost( 75 ) < upgradeCost( 95 ) );
	const attrs = startingAttributes( { height: 1.85, wingspan: 1.9, body: 'slim', position: 'PG' }, 0.6 );
	assert.ok( overall( attrs, 'PG' ) > overall( attrs, 'C' ) );

} );

test( 'players carry momentum: they need time to reach speed and room to stop', () => {

	const p = new Player( hero(), 0, 0 );
	p.intent.mx = 1;
	p.intent.sprint = true;
	step( p, 6 );
	assert.ok( p.speed < p.body.sprint * 0.4, 'no instant top speed' );
	step( p, 120 );
	assert.ok( p.speed > p.body.sprint * 0.85, `top speed ${ p.speed }` );
	const x = p.x;
	p.intent.mx = 0;
	step( p, 60 );
	assert.ok( p.speed < 0.1 && p.x - x > 0.8, `stopped in ${ p.x - x }` );

} );

test( 'sprinting drains stamina, resting restores it, and tired players are slower', () => {

	const p = new Player( hero(), 0, 0 );
	p.intent.mz = 1;
	p.intent.sprint = true;
	step( p, 60 * 14 );
	assert.ok( p.stamina < 0.35, `stamina ${ p.stamina }` );
	const tired = p.topSpeed( false, 0 );
	p.intent.mz = 0;
	step( p, 60 * 14 );
	assert.ok( p.stamina > 0.7 );
	assert.ok( p.topSpeed( false, 0 ) > tired );

} );

test( 'jump height follows the vertical attribute', () => {

	const height = v => {

		const h = hero();
		h.attrs.vertical = v;
		const p = new Player( h, 0, 0 );
		p.leap( p.body.jump );
		let top = 0;
		for ( let i = 0; i < 90; i ++ ) {

			p.integrate();
			top = Math.max( top, p.y );

		}

		return top;

	};

	assert.ok( height( 95 ) > height( 45 ) + 0.25 );

} );

test( 'bodies do not overlap, and the stronger planted player holds ground', () => {

	const big = new Player( hero( { height: 2.12, wingspan: 2.2, body: 'power', position: 'C' } ), 0, 0 );
	const small = new Player( hero( { height: 1.8, wingspan: 1.85, body: 'slim', position: 'PG' } ), 1, 0 );
	big.place( 0, 0 );
	big.setTime = 1;
	small.place( 0.5, 0 );
	small.vx = - 4;
	let hits = 0;
	for ( let i = 0; i < 30; i ++ ) {

		resolveContacts( [ big, small ], () => hits ++ );
		big.locomote( false, null );
		big.integrate();
		small.integrate();

	}

	assert.ok( hits > 0 );
	assert.ok( Math.abs( small.x - big.x ) > ( big.body.radius + small.body.radius ) * 0.9 );
	assert.ok( Math.abs( big.x ) < 0.4, `big moved ${ big.x }` );
	assert.ok( small.vx > - 1.6, `small still at ${ small.vx }` );

} );

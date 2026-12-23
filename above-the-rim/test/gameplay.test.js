import test from 'node:test';
import assert from 'node:assert/strict';
import { COURT, RIM } from '../src/sim/constants.js';
import { MOVES } from '../src/sim/Moves.js';
import { hero, liveDuel, park, run, game } from './helpers.js';

const tall = () => hero( { height: 2.08, wingspan: 2.2, position: 'SF', attrs: { ...hero().attrs, vertical: 90, finishing: 90, shooting: 90 } } );

/** Presses shoot, holds for a time, lets go, and returns the events until the shot resolves. */
function shootFor( m, u, hold ) {

	let t = 0;
	return run( m, 5, ( x, ev ) => {

		u.intent.shoot = t < hold;
		t += 1 / 60;
		return ev.some( e => e.type === 'basket' || e.type === 'miss' );

	} );

}

test( 'moving with the ball starts a live dribble that hits the floor in rhythm', () => {

	const { m, u, d } = liveDuel();
	park( d );
	let low = 9, high = 0;
	const ev = run( m, 2, () => {

		u.intent.mz = 0.5;
		low = Math.min( low, m.ball.body.y );
		high = Math.max( high, m.ball.dribbling ? m.ball.body.y : 0 );
		return false;

	} );
	assert.ok( ev.filter( e => e.type === 'dribble' ).length >= 3 );
	assert.ok( low < 0.16 && high > 0.7 && high < 1.4 );

} );

test( 'every dribble move runs, keeps the ball and changes hands when it should', () => {

	for ( const name in MOVES ) {

		const { m, u, d } = liveDuel();
		park( d );
		run( m, 0.6, () => {

			u.intent.mx = 0.6;
			return false;

		} );
		const hand = u.hand, x = u.x, z = u.z;
		u.intent.move = name;
		const ev = run( m, 0.7 );
		assert.ok( ev.some( e => e.type === 'move' && e.move === name ), name );
		assert.equal( m.ball.holder, u, name );
		assert.equal( u.hand, MOVES[ name ].switchHand ? - hand : hand, name );
		if ( MOVES[ name ].side > 0 ) assert.ok( Math.abs( u.z - z ) > 0.25, `${ name } moved ${ u.z - z }` );
		if ( name === 'stepback' ) assert.ok( u.x < x + 0.1 );

	}

} );

test( 'a well-timed open jumper goes in, and timing feedback is reported', () => {

	let makes = 0;
	for ( let seed = 1; seed <= 20; seed ++ ) {

		const { m, u, d } = liveDuel( { seed, hero: tall() } );
		park( d );
		u.place( COURT.hoopX - 5, 0, Math.PI / 2 );
		m.rules.needClear = false;
		const ev = shootFor( m, u, 0.55 );
		const shot = ev.find( e => e.type === 'shot' ).shot;
		assert.equal( shot.kind, 'jumper' );
		assert.ok( Math.abs( shot.timing ) < 0.03 && shot.perfect );
		if ( ev.some( e => e.type === 'basket' ) ) makes ++;

	}

	assert.ok( makes >= 18, `${ makes } of 20` );

} );

test( 'tapping shoot is a pump fake and ends the dribble', () => {

	const { m, u, d } = liveDuel();
	park( d );
	run( m, 0.5, () => {

		u.intent.mx = 0.4;
		return false;

	} );
	u.intent.mx = 0;
	const ev = shootFor( m, u, 0.06 ).concat( run( m, 0.6 ) );
	assert.ok( ev.some( e => e.type === 'pump' ) && ! ev.some( e => e.type === 'shot' ) );
	assert.ok( u.usedDribble );
	const x = u.x;
	run( m, 0.8, () => {

		u.intent.mx = 1;
		return false;

	} );
	assert.ok( Math.abs( u.x - x ) < 0.25, 'cannot dribble again' );

} );

test( 'an athletic wing dunks on the run, through the rim and downwards', () => {

	const { m, u, d } = liveDuel( { hero: tall() } );
	park( d );
	u.place( COURT.hoopX - 6, 0.4, Math.PI / 2 );
	let peak = 0;
	const ev = run( m, 4, ( x, all ) => {

		u.intent.mx = 1;
		u.intent.mz = - 0.05;
		u.intent.sprint = true;
		const near = COURT.hoopX - u.x < 2.7;
		u.intent.shoot = near;
		if ( m.ball.holder === u ) peak = Math.max( peak, m.ball.body.y );
		return all.some( e => e.type === 'basket' || e.type === 'miss' );

	} );
	assert.equal( ev.find( e => e.type === 'shot' ).shot.kind, 'dunk' );
	assert.ok( peak > RIM.y + 0.1, `ball peaked at ${ peak }` );
	assert.equal( u.stats.dunks, 1 );

} );

test( 'a pass leads a moving teammate and is caught', () => {

	const m = game( '3v3', { hero: hero( { position: 'PG', height: 1.9 } ), firstBall: 0, seed: 5 } );
	run( m, 6, x => x.rules.phase === 'live' );
	m.teams[ 1 ].players.forEach( park );
	const u = m.user;
	u.intent.passTarget = m.teams[ 0 ].players.find( p => p !== u ).index;
	u.intent.pass = true;
	const ev = run( m, 2, ( x, all ) => all.some( e => e.type === 'catch' ) );
	assert.ok( ev.some( e => e.type === 'pass' ) && ev.some( e => e.type === 'catch' ) );

} );

test( 'stealing works from a good position and depends on skill', () => {

	const attempt = ( defense, handling ) => {

		let won = 0;
		for ( let seed = 1; seed <= 60; seed ++ ) {

			const h = hero();
			h.attrs = { ...h.attrs, defense };
			const m = game( '1v1', { hero: h, firstBall: 1, seed } );
			run( m, 6, x => x.rules.phase === 'live' );
			const u = m.user, d = m.teams[ 1 ].players[ 0 ];
			d.skill.handling = handling;
			let t = 0;
			run( m, 1, ( x, all ) => {

				const b = m.ball.body;
				Object.assign( u, { x: b.x + 0.55, z: b.z, yaw: - Math.PI / 2, vx: 0, vz: 0 } );
				if ( t === 0 ) u.intent.steal = true;
				t ++;
				return all.some( e => [ 'steal', 'poke', 'foul' ].includes( e.type ) );

			} ).forEach( e => {

				if ( e.type === 'steal' || e.type === 'poke' ) won ++;

			} );

		}

		return won;

	};

	const good = attempt( 95, 0.2 ), bad = attempt( 35, 0.95 );
	assert.ok( good > 15, `good hands won ${ good }` );
	assert.ok( bad < good * 0.6, `poor hands won ${ bad }` );

} );

test( 'a timed jump swats a shot, and blocks are credited', () => {

	let blocks = 0;
	for ( let seed = 1; seed <= 40; seed ++ ) {

		const h = hero( { height: 2.18, wingspan: 2.36, position: 'C', body: 'athletic' } );
		h.attrs = { ...h.attrs, defense: 95, vertical: 85 };
		const m = game( '1v1', { hero: h, firstBall: 1, seed } );
		run( m, 6, x => x.rules.phase === 'live' );
		const u = m.user, d = m.teams[ 1 ].players[ 0 ];
		d.place( COURT.hoopX - 3.6, 0, Math.PI / 2 );
		d.controlled = true;
		d.intent.shoot = true;
		d.intent.autoRelease = true;
		run( m, 1, () => {

			u.place( d.x + 0.62, d.z, - Math.PI / 2 );
			return !! d.action && d.action.t > 0.14;

		} );
		u.intent.block = true;
		run( m, 1 );
		blocks += u.stats.blk;

	}

	assert.ok( blocks >= 12, `${ blocks } blocks` );

} );

test( 'pressure from a defender shows up as contest on the shot', () => {

	const contest = near => {

		const { m, u, d } = liveDuel( { hero: tall() } );
		u.place( COURT.hoopX - 5, 0, Math.PI / 2 );
		let t = 0;
		const ev = run( m, 2, ( x, all ) => {

			Object.assign( d, near ? { x: u.x + 0.8, z: 0, yaw: - Math.PI / 2 } : { x: u.x - 5, z: 3 }, { vx: 0, vz: 0 } );
			u.intent.shoot = t ++ < 33;
			return all.some( e => e.type === 'shot' );

		} );
		return ev.find( e => e.type === 'shot' ).shot.contest;

	};

	const near = contest( true ), far = contest( false );
	assert.ok( near > 0.2 && far < 0.05, `${ near } against ${ far }` );

} );

test( 'missed shots can be rebounded and are credited', () => {

	let boards = 0;
	for ( let seed = 1; seed <= 12; seed ++ ) {

		const m = game( '3v3', { seed } );
		const ev = run( m, 60 );
		boards += ev.filter( e => e.type === 'rebound' ).length;
		const credited = m.players.reduce( ( s, p ) => s + p.stats.reb, 0 );
		assert.equal( credited, ev.filter( e => e.type === 'rebound' ).length );

	}

	assert.ok( boards > 15 );

} );

import test from 'node:test';
import assert from 'node:assert/strict';
import { COURT } from '../src/sim/constants.js';
import { game, hero, liveDuel, park, run } from './helpers.js';

test( 'stepping out of bounds turns the ball over', () => {

	const { m, u, d } = liveDuel();
	park( d );
	u.place( 8, 6.9, 0 );
	const ev = run( m, 6, ( x, all ) => {

		u.intent.mz = 1;
		u.intent.sprint = true;
		return all.some( e => e.type === 'checkUp' );

	} );
	assert.ok( ev.some( e => e.type === 'message' && e.text === 'Out of bounds' ) );
	assert.equal( m.rules.possession, 1 );
	assert.equal( u.stats.tov, 1 );

} );

test( 'holding the ball too long is a shot clock violation', () => {

	const { m, d } = liveDuel();
	park( d );
	const ev = run( m, 18, ( x, all ) => all.some( e => e.type === 'message' ) );
	assert.ok( ev.some( e => e.text === 'Shot clock violation' ) );

} );

test( 'half court: a defensive rebound has to be cleared before a basket counts', () => {

	const { m, u, d } = liveDuel( { firstBall: 1 } );
	park( d );
	m.releaseBall( 'loose' );
	m.give( u, 'rebound' );
	u.place( COURT.hoopX - 2, 0, Math.PI / 2 );
	assert.equal( m.rules.needClear, true );
	const ev = run( m, 6, ( x, all ) => {

		if ( ! u.action && m.ball.holder === u ) {

			u.intent.shoot = true;
			u.intent.autoRelease = true;

		}

		return all.some( e => e.type === 'net' );

	} );
	assert.ok( ev.some( e => e.type === 'net' ) );
	assert.equal( m.teams[ 0 ].score, 0 );

	const again = liveDuel( { firstBall: 1 } );
	park( again.d );
	again.m.releaseBall( 'loose' );
	again.m.give( again.u, 'rebound' );
	again.u.place( COURT.hoopX - 7.2, 0, 0 );
	run( again.m, 0.1 );
	assert.equal( again.m.rules.needClear, false );

} );

test( 'a half-court game ends at the target score with a winner', () => {

	const m = game( '1v1', { seed: 8 } );
	run( m, 900, x => x.rules.finished );
	assert.ok( m.rules.finished );
	assert.ok( m.teams[ m.rules.winner ].score >= 11 );
	assert.ok( m.teams[ m.rules.winner ].score > m.teams[ 1 - m.rules.winner ].score );

} );

test( 'fouls on made shots give one free throw, on misses two or three', () => {

	const m = game( '5v5', { seed: 4 } );
	run( m, 20, x => x.rules.phase === 'live' && x.ball.holder && x.rules.possession >= 0 );
	const shooter = m.ball.holder, by = m.teams[ 1 - shooter.team ].players[ 0 ];
	m.rules.foul( { kind: 'shooting', by, on: shooter } );
	assert.equal( by.stats.pf, 1 );
	m.shot = { shooter, kind: 'jumper', side: m.attackSide( shooter.team ), value: 3, three: true, t: 1, fouledBy: by, done: false };
	m.rules.onMiss( m.shot );
	run( m, 4, x => x.rules.phase === 'freethrow' );
	assert.equal( m.rules.ft.total, 3 );
	assert.equal( shooter.stats.fga, 0, 'a fouled miss is not an attempt' );
	const before = m.teams[ shooter.team ].score;
	run( m, 20, x => x.rules.phase !== 'freethrow' );
	assert.equal( shooter.stats.fta, 3 );
	assert.equal( m.teams[ shooter.team ].score - before, shooter.stats.ftm );

} );

test( 'full game: four quarters, sides swap at half, box score adds up', () => {

	const m = game( '5v5', { seed: 11, periodMinutes: 1 } );
	const first = m.attackSide( 0 );
	const ev = run( m, 1500, x => x.rules.finished );
	assert.ok( m.rules.finished );
	assert.ok( ev.filter( e => e.type === 'periodEnd' ).length >= 3 );
	assert.equal( m.attackSide( 0 ), - first );

	for ( const t of m.teams ) {

		const pts = t.players.reduce( ( s, p ) => s + p.stats.pts, 0 );
		assert.equal( pts, t.score );
		const made = t.players.reduce( ( s, p ) => s + ( p.stats.fgm - p.stats.tpm ) * 2 + p.stats.tpm * 3 + p.stats.ftm, 0 );
		assert.equal( made, t.score );
		assert.equal( t.periodScores.reduce( ( a, b ) => a + b, 0 ), t.score );
		for ( const p of t.players ) assert.ok( p.stats.fgm <= p.stats.fga && p.stats.tpm <= p.stats.tpa && p.stats.ftm <= p.stats.fta );

	}

} );

test( 'crossing back over half court is a violation', () => {

	const m = game( '5v5', { seed: 6, hero: hero( { position: 'PG', height: 1.88, wingspan: 1.92 } ) } );
	run( m, 30, x => x.rules.phase === 'live' && x.rules.possession >= 0 );
	m.teams[ 1 ].players.forEach( park );
	const u = m.user;
	m.releaseBall( 'loose' );
	m.rules.possession = 0;
	m.give( u, 'loose' );
	const s = m.attackSide( 0 );
	u.place( s * 1.2, 0, 0 );
	run( m, 0.2 );
	const ev = run( m, 3, ( x, all ) => {

		u.intent.mx = - s;
		return all.some( e => e.type === 'message' );

	} );
	assert.ok( ev.some( e => e.text === 'Backcourt violation' ) );

} );

test( 'a shot released before the horn still counts', () => {

	const m = game( '5v5', { seed: 2, periodMinutes: 1 } );
	run( m, 20, x => x.rules.phase === 'live' && x.ball.holder && x.rules.possession >= 0 );
	const p = m.ball.holder, side = m.attackSide( p.team );
	m.teams[ 1 - p.team ].players.forEach( park );
	p.controlled = true;
	p.place( side * ( COURT.hoopX - 2 ), 0, side * Math.PI / 2 );
	p.stats.pts = 0;
	m.rules.clock = 0.75;
	p.intent.shoot = true;
	p.intent.autoRelease = true;
	const ev = run( m, 4, x => x.rules.phase === 'break' );
	assert.ok( ev.some( e => e.type === 'shot' ) );
	assert.equal( m.rules.phase, 'break' );
	if ( ev.some( e => e.type === 'net' ) ) assert.equal( p.stats.pts, 2 );

} );

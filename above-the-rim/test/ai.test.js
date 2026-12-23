import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/Match.js';
import { gameConfig } from '../src/sim/Modes.js';
import { TEAMS } from '../src/sim/Teams.js';
import { game, hero, run } from './helpers.js';

test( 'teams run every play in the book and screens make contact', () => {

	const seen = {};
	let hits = 0, switches = 0;
	for ( let seed = 1; seed <= 3; seed ++ ) {

		const m = game( '5v5', { seed, periodMinutes: 2, difficulty: 'allstar', home: TEAMS[ 18 + seed ], away: TEAMS[ 24 - seed ] } );
		for ( const e of run( m, 420 ) ) {

			if ( e.type === 'play' ) seen[ e.name ] = ( seen[ e.name ] || 0 ) + 1;
			if ( e.type === 'screenHit' ) hits ++;
			if ( e.type === 'defenseSwitch' ) switches ++;

		}

	}

	for ( const name of [ 'pickroll', 'giveandgo', 'isolation', 'post', 'pindown', 'motion' ] ) assert.ok( seen[ name ] > 0, name );
	assert.ok( hits > 10, `${ hits } screens` );
	assert.ok( switches > 3, `${ switches } switches` );

} );

test( 'AI sees the past: reaction time shrinks with awareness and defense', () => {

	const slow = game( '1v1', { difficulty: 'rookie' } ), fast = game( '1v1', { difficulty: 'legend' } );
	const d = m => m.perception.delay( m.teams[ 1 ].players[ 0 ] );
	assert.ok( d( slow ) > d( fast ) + 0.08 );
	assert.ok( d( fast ) >= 0.08, 'nobody reacts instantly' );

	const m = slow, a = m.teams[ 0 ].players[ 0 ], b = m.teams[ 1 ].players[ 0 ];
	run( m, 1 );
	a.x += 3;
	m.perception.record();
	assert.ok( Math.abs( m.perception.see( b, a ).x - a.x ) > 1.5, 'a sudden jump is not seen at once' );

} );

test( 'defenders adapt to habits', () => {

	const m = game( '1v1', { hero: hero(), firstBall: 0 } );
	const s = m.scouting[ 0 ], u = m.user;
	assert.equal( s.driveBias( u ), 0 );
	for ( let i = 0; i < 8; i ++ ) s.noteDrive( u, 1 );
	assert.ok( s.driveBias( u ) > 0.8 );
	for ( let i = 0; i < 8; i ++ ) s.noteShot( u, { kind: 'jumper', three: true, distance: 7 } );
	assert.ok( s.rangeBias( u ) > 0.8 );
	for ( let i = 0; i < 10; i ++ ) s.noteMove( u, 'crossover', - 1 );
	assert.ok( s.moveHabit( u, 'crossover' ) > 0.8 );
	assert.ok( s.summary( u ).length >= 2 );

	// The on-ball gap tightens against a shooter and shades towards the habit.
	const place = shots => {

		const x = game( '1v1', { hero: hero(), firstBall: 0, difficulty: 'legend', seed: 12 } );
		if ( shots ) for ( let i = 0; i < 8; i ++ ) {

			x.scouting[ 0 ].noteShot( x.user, { kind: 'jumper', three: true, distance: 7 } );
			x.scouting[ 0 ].noteDrive( x.user, 1 );

		}

		run( x, 6, y => y.rules.phase === 'live' );
		let gap = 0, lateral = 0, n = 0;
		run( x, 2, () => {

			const q = x.teams[ 1 ].players[ 0 ], p = x.user;
			gap += Math.hypot( q.x - p.x, q.z - p.z );
			lateral += p.z - q.z; // hero faces +x, so left is -z
			n ++;
			return false;

		} );
		return { gap: gap / n, lateral: lateral / n };

	};

	const before = place( false ), after = place( true );
	assert.ok( after.gap < before.gap - 0.12, `${ before.gap } then ${ after.gap }` );
	assert.ok( after.lateral > before.lateral + 0.15, `${ before.lateral } then ${ after.lateral }` );

} );

test( 'smarter teams win more with identical players', () => {

	let wins = 0, games = 0;
	for ( let seed = 1; seed <= 24; seed ++ ) {

		const c = gameConfig( { mode: '3v3', home: TEAMS[ 20 ], away: TEAMS[ 20 ], spectate: true, seed } );
		c.teams[ 0 ].iq = 1;
		c.teams[ 1 ].iq = 0.1;
		const m = new Match( c );
		run( m, 1500, x => x.rules.finished );
		games ++;
		if ( m.rules.winner === 0 ) wins ++;

	}

	assert.ok( wins / games >= 0.6, `${ wins } of ${ games }` );

} );

test( 'box scores stay in a believable range', () => {

	const sum = { fga: 0, fgm: 0, tpa: 0, tpm: 0, fta: 0, ftm: 0, blk: 0, stl: 0, tov: 0, ast: 0, dunks: 0 };
	let poss = 0;
	for ( let seed = 1; seed <= 5; seed ++ ) {

		const m = game( '5v5', { seed, home: TEAMS[ 17 + seed ], away: TEAMS[ 25 - seed ], difficulty: 'allstar' } );
		run( m, 1500, x => x.rules.finished );
		poss += m.teams[ 0 ].possessions + m.teams[ 1 ].possessions;
		for ( const p of m.players ) for ( const k in sum ) sum[ k ] += p.stats[ k ];

	}

	const within = ( v, lo, hi, name ) => assert.ok( v >= lo && v <= hi, `${ name } ${ v.toFixed( 3 ) }` );
	within( sum.fgm / sum.fga, 0.38, 0.58, 'field goal rate' );
	within( sum.tpm / sum.tpa, 0.26, 0.48, 'three-point rate' );
	within( sum.tpa / sum.fga, 0.12, 0.55, 'share of threes' );
	within( sum.ftm / sum.fta, 0.62, 0.92, 'free throw rate' );
	within( sum.tov / poss, 0.06, 0.3, 'turnover rate' );
	within( sum.blk / sum.fga, 0.02, 0.25, 'block rate' );
	assert.ok( sum.ast > 0.3 * sum.fgm );

} );

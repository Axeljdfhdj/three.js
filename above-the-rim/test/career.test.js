import test from 'node:test';
import assert from 'node:assert/strict';
import { Random } from '../src/core/math.js';
import { Match } from '../src/sim/Match.js';
import { gameConfig } from '../src/sim/Modes.js';
import { ATTRIBUTES, attributeCaps, overall, upgradeCost } from '../src/sim/Attributes.js';
import { SaveFile, cleanHero, defaultSave, restore } from '../src/career/Save.js';
import { acceptOffer, finishDrill, finishGame, matchSetup, nextEvent, objectivesFor, startCareer } from '../src/career/Career.js';
import { performance, recordGame, summarize, upgrade } from '../src/career/Progress.js';
import { emptyStandings, addResult, ranking, roundRobin, simulateScore } from '../src/career/League.js';
import { ACHIEVEMENTS, unlock } from '../src/career/Achievements.js';

const ZERO = { pts: 0, reb: 0, oreb: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, dunks: 0, perfect: 0, plusMinus: 0, contests: 0, screens: 0, ankles: 0 };

function fakeSummary( e, won, strong ) {

	const half = e.mode !== '5v5', size = Number( e.mode[ 0 ] );
	const line = Object.assign( {}, ZERO, strong ? { pts: half ? 7 : 11, reb: 4, ast: 3, stl: 1, fgm: 5, fga: 9, plusMinus: 5, contests: 3 } : { pts: 2, reb: 1, tov: 2, fgm: 1, fga: 7, plusMinus: - 8 } );
	const players = () => Array.from( { length: size }, () => ( { name: 'x', number: 1, position: 'SG', stats: Object.assign( {}, ZERO ) } ) );
	const teams = [ { players: players() }, { players: players() } ];
	teams[ 0 ].players[ 0 ].stats = line;
	return { mode: e.mode, half, minutes: 2, target: { '1v1': 11, '2v2': 15, '3v3': 21 }[ e.mode ] || 0, difficulty: 0.5, score: won ? [ 21, 15 ] : [ 14, 21 ], won, user: { team: 0, slot: 0, locked: true }, teams };

}

function playThrough( seed, winRate, strong, limit = 400 ) {

	const save = defaultSave(), rng = new Random( seed );
	save.career = startCareer( save.hero, seed );
	const seen = new Set(), reached = {};

	for ( let i = 0; i < limit; i ++ ) {

		let c = save.career;
		seen.add( c.chapter );
		if ( reached[ c.chapter ] === undefined ) reached[ c.chapter ] = i;

		if ( c.phase === 'offers' ) {

			assert.ok( c.offers.length > 0 );
			for ( const o of c.offers ) assert.ok( o.bonus > 0 );
			assert.ok( acceptOffer( save, rng.pick( c.offers ).teamId ) );
			continue;

		}

		const e = nextEvent( c );
		assert.ok( e, `career stuck in chapter ${ c.chapter }` );
		const setup = matchSetup( save, e );
		if ( e.type === 'game' ) {

			assert.notEqual( e.opponent, c.teamId );
			assert.equal( objectivesFor( c, save.hero, e ).length, 2 );
			assert.ok( setup.away && setup.home );
			finishGame( save, e, fakeSummary( e, rng.chance( winRate ), strong ) );

		} else finishDrill( save, e, { medal: strong ? 2 : 0, value: 3 } );

		// Storage round trip at every step
		save.career = c = restore( JSON.stringify( save ) ).career;
		if ( c.titles.some( t => t.name === 'League champion' ) && c.season > 2 ) break;

	}

	return { save, seen, reached };

}

test( 'a strong career reaches the championship', () => {

	const { save, seen, reached } = playThrough( 5, 0.85, true );
	assert.equal( seen.size, 5 );
	assert.ok( save.career.titles.some( t => t.name === 'League champion' ) );
	assert.ok( reached[ 4 ] > 12 && reached[ 4 ] < 60, `reached the pros after ${ reached[ 4 ] } events` );

} );

test( 'a poor career never gets stuck', () => {

	for ( const seed of [ 1, 2, 3 ] ) {

		const { save, seen } = playThrough( seed, 0.12, false, 260 );
		assert.ok( seen.size >= 3, `only saw ${ seen.size } chapters` );
		assert.ok( save.career.level > 1 );

	}

} );

test( 'league tables add up', () => {

	const ids = [ 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h' ], rounds = roundRobin( ids ), table = emptyStandings( ids ), rng = new Random( 3 );
	assert.equal( rounds.length, 7 );
	const pairs = new Set();

	for ( const r of rounds ) {

		assert.equal( new Set( r.flat() ).size, 8 );
		for ( const [ a, b ] of r ) {

			pairs.add( [ a, b ].sort().join() );
			const [ x, y ] = simulateScore( rng, 0.7, 0.75, 2 );
			assert.notEqual( x, y );
			addResult( table, a, b, x, y );

		}

	}

	assert.equal( pairs.size, 28 );
	assert.equal( Object.values( table ).reduce( ( s, t ) => s + t.w, 0 ), 28 );
	assert.equal( Object.values( table ).reduce( ( s, t ) => s + t.pf - t.pa, 0 ), 0 );
	const order = ranking( table );
	for ( let i = 1; i < order.length; i ++ ) assert.ok( table[ order[ i - 1 ] ].w >= table[ order[ i ] ].w );
	let better = 0;
	for ( let i = 0; i < 400; i ++ ) if ( ( s => s[ 0 ] > s[ 1 ] )( simulateScore( rng, 0.8, 0.7, 2 ) ) ) better ++;
	assert.ok( better > 230 && better < 380, `${ better } of 400` );

} );

test( 'skill points buy attributes up to the cap', () => {

	const save = defaultSave();
	save.career = startCareer( save.hero, 9 );
	save.career.sp = 5000;
	const caps = attributeCaps( save.hero );
	const cost = upgradeCost( save.hero.attrs.shooting );
	assert.ok( upgrade( save.hero, save.career, 'shooting' ) );
	assert.equal( save.career.sp, 5000 - cost );
	for ( const a of ATTRIBUTES ) while ( upgrade( save.hero, save.career, a ) );
	for ( const a of ATTRIBUTES ) assert.equal( save.hero.attrs[ a ], caps[ a ] );
	save.career.sp = 0;
	save.hero.attrs.speed --;
	assert.equal( upgrade( save.hero, save.career, 'speed' ), false );

} );

test( 'growth keeps pace with the opposition', () => {

	const { save, reached } = playThrough( 11, 0.7, true, 45 );
	// Spend everything on the best matching attributes.
	const spend = [ 'shooting', 'handling', 'speed', 'finishing', 'defense', 'passing' ];
	let total = save.career.sp, i = 0, misses = 0;
	while ( misses < spend.length ) {

		if ( upgrade( save.hero, save.career, spend[ i ++ % spend.length ] ) ) misses = 0;
		else misses ++;

	}

	total -= save.career.sp;
	const o = overall( save.hero.attrs, save.hero.position );
	assert.ok( total > 250, `${ total } points spent` );
	assert.ok( o >= 68, `overall ${ o } after ${ JSON.stringify( reached ) }` );

} );

test( 'damaged saves fall back to something playable', () => {

	for ( const bad of [ null, '', '{', '[]', '7', '{"version":99}', '{"version":1,"hero":{"height":"tall","attrs":{"speed":900}},"career":{"chapter":"x"}}' ] ) {

		const s = restore( bad );
		assert.equal( s.career, null );
		assert.ok( s.hero.height > 1.5 );
		for ( const a of ATTRIBUTES ) assert.ok( s.hero.attrs[ a ] >= 25 && s.hero.attrs[ a ] <= 99 );

	}

	const h = cleanHero( { position: 'C', height: 1.2, name: '   ', look: { skin: 'url(x)' } } );
	assert.ok( h.height >= 2.03 );
	assert.equal( h.name, 'Rio Calder' );
	assert.match( h.look.skin, /^#/ );

} );

test( 'storage failures are reported, not thrown', () => {

	const broken = { getItem() {

		throw new Error( 'denied' );

	}, setItem() {

		throw new Error( 'denied' );

	} };
	const f = new SaveFile( broken );
	assert.equal( f.available, false );
	assert.equal( f.write(), false );
	const map = new Map(), ok = new SaveFile( { getItem: k => map.get( k ) || null, setItem: ( k, v ) => map.set( k, v ) } );
	ok.data.records.streak = 12;
	ok.data.records.drills.shooting = { best: 9, medal: 2 };
	ok.data.records.modes[ '1v1' ] = { played: 3, won: 2 };
	assert.ok( ok.write() );
	const again = new SaveFile( { getItem: k => map.get( k ), setItem() {} } );
	assert.equal( again.data.records.streak, 12 );
	assert.equal( again.data.records.drills.shooting.medal, 2 );
	assert.equal( again.data.records.modes[ '1v1' ].won, 2 );

} );

test( 'a real match feeds the career', () => {

	const save = defaultSave();
	save.career = startCareer( save.hero, 21 );
	const e = nextEvent( save.career ), setup = matchSetup( save, e );
	const m = new Match( gameConfig( { mode: setup.mode, home: setup.home, away: setup.away, hero: save.hero, seed: setup.seed } ) );
	// Nobody holds the controller, so let the AI play the hero.
	m.setUser( null );
	for ( let i = 0; i < 60 * 60 * 12 && ! m.rules.finished; i ++ ) {

		m.step();
		m.events.length = 0;

	}

	assert.ok( m.rules.finished );
	m.setUser( m.teams[ 0 ].players[ 0 ] );
	const s = summarize( m );
	assert.equal( s.teams[ 0 ].players[ 0 ].stats.pts, s.score[ 0 ] );
	assert.ok( performance( s, s.teams[ 0 ].players[ 0 ].stats ) > - 2 );
	recordGame( save, s );
	const r = finishGame( save, e, s );
	assert.ok( r.sp > 0 && r.grade );
	assert.equal( save.totals.games, 1 );
	const got = unlock( { save, summary: s, stats: s.teams[ 0 ].players[ 0 ].stats, event: e, report: r } );
	assert.equal( got.some( a => a.id === 'first' ), s.won );

} );

test( 'achievement tests tolerate missing context', () => {

	const save = defaultSave();
	for ( const a of ACHIEVEMENTS ) assert.ok( ! a.test( { save } ), a.id );
	assert.equal( new Set( ACHIEVEMENTS.map( a => a.id ) ).size, ACHIEVEMENTS.length );

} );

import { clamp } from '../core/math.js';
import { attributeCaps, upgradeCost } from '../sim/Attributes.js';
import { emptyTotals } from './Save.js';

const GRADES = [[ 1.85, 'A+' ], [ 1.5, 'A' ], [ 1.25, 'A-' ], [ 1.05, 'B+' ], [ 0.85, 'B' ], [ 0.68, 'C+' ], [ 0.5, 'C' ], [ 0.3, 'D' ], [ - 99, 'F' ]];

/** Reduces a finished match to plain data for saving, box scores and rewards. */
export function summarize( match ) {

	const c = match.config, u = match.user;

	return {
		mode: c.mode, half: !! c.half, minutes: ( c.periodLength || 0 ) / 60, target: c.targetScore || 0, difficulty: c.difficulty,
		score: match.teams.map( t => t.score ), periods: match.teams.map( t => t.periodScores.slice() ),
		won: u ? match.rules.winner === u.team : null, overtime: !! match.rules.overtime,
		user: u ? { team: u.team, slot: u.slot, locked: match.lockUser } : null,
		teams: match.teams.map( t => ( {
			name: t.name, abbr: t.abbr, colors: t.colors,
			players: t.players.map( p => ( { name: p.profile.name, number: p.profile.number, position: p.profile.position, stats: Object.assign( {}, p.stats ) } ) )
		} ) ),
		result: match.rules.result || null
	};

}

/** Production compared with an average player in the same game, 1 = average. */
export function performance( summary, stats ) {

	const scale = summary.half ? 2 : 1;
	const value = stats.pts * scale + stats.reb * 1.2 + stats.ast * 1.6 + ( stats.stl + stats.blk ) * 2.4 - stats.tov * 1.4
		- ( stats.fga - stats.fgm ) * 0.7 - ( stats.fta - stats.ftm ) * 0.4 + stats.contests * 0.35 + stats.screens * 0.3;
	const size = summary.teams[ 0 ].players.length;
	const expected = summary.half ? ( summary.target || 15 ) * 1.75 / size + 1.5 : Math.max( 3, summary.minutes * 4 * 0.98 );
	return value / expected;

}

export function gradeFor( ratio ) {

	return GRADES.find( g => ratio >= g[ 0 ] )[ 1 ];

}

export function xpForLevel( level ) {

	return 160 + level * 30;

}

/** Adds experience and returns the number of levels gained. */
export function addXp( career, amount ) {

	let gained = 0;
	career.xp += amount;

	while ( career.xp >= xpForLevel( career.level ) ) {

		career.xp -= xpForLevel( career.level );
		career.level ++;
		career.sp += 6;
		gained ++;

	}

	return gained;

}

/** Buys one point of an attribute. Returns false when capped or too expensive. */
export function upgrade( hero, career, attr ) {

	const value = hero.attrs[ attr ], cap = attributeCaps( hero )[ attr ], cost = upgradeCost( value );
	if ( value >= cap || career.sp < cost ) return false;
	career.sp -= cost;
	hero.attrs[ attr ] = value + 1;
	return true;

}

export function addTotals( totals, stats, won ) {

	totals.games ++;
	if ( won ) totals.wins ++;
	for ( const k in totals ) if ( k !== 'games' && k !== 'wins' ) totals[ k ] += stats[ k ] || 0;
	return totals;

}

export function percent( made, tried ) {

	return tried ? Math.round( made / tried * 1000 ) / 10 : 0;

}

export function averages( t ) {

	const g = Math.max( 1, t.games ), r = v => Math.round( v / g * 10 ) / 10;
	return { pts: r( t.pts ), reb: r( t.reb ), ast: r( t.ast ), stl: r( t.stl ), blk: r( t.blk ), tov: r( t.tov ), fg: percent( t.fgm, t.fga ), tp: percent( t.tpm, t.tpa ), ft: percent( t.ftm, t.fta ) };

}

/** Records shared by every mode: totals, highs and wins per mode. */
export function recordGame( save, summary ) {

	const u = summary.user;
	if ( ! u ) return;
	const m = save.records.modes[ summary.mode ] || ( save.records.modes[ summary.mode ] = { played: 0, won: 0 } );
	m.played ++;
	if ( summary.won ) m.won ++;
	if ( ! u.locked ) return;
	const s = summary.teams[ u.team ].players[ u.slot ].stats, highs = save.records.highs;
	addTotals( save.totals, s, summary.won );
	for ( const k in highs ) highs[ k ] = Math.max( highs[ k ], s[ k ] );

}

export { emptyTotals };

/** Fraction of the way to the next level. */
export function levelProgress( career ) {

	return clamp( career.xp / xpForLevel( career.level ), 0, 1 );

}

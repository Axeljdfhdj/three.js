import { teamRoster } from './Teams.js';

// Builds match configurations. Nothing in here knows about rendering or menus.

export const DIFFICULTIES = {
	rookie: { label: 'Rookie', iq: 0.25, leniency: 1.55 },
	pro: { label: 'Pro', iq: 0.5, leniency: 1.2 },
	allstar: { label: 'All-star', iq: 0.75, leniency: 1 },
	legend: { label: 'Legend', iq: 1, leniency: 0.82 }
};

export const MODES = {
	'1v1': { label: '1v1', note: 'Half court, first to 11', size: 1, half: true, target: 11, shotClock: 14 },
	'2v2': { label: '2v2', note: 'Half court, first to 15', size: 2, half: true, target: 15, shotClock: 14 },
	'3v3': { label: '3v3', note: 'Half court, first to 21', size: 3, half: true, target: 21, shotClock: 14 },
	'5v5': { label: '5v5', note: 'Full court, four quarters', size: 5, half: false, shotClock: 24 }
};

function side( team, players, iq ) {

	return { id: team.id, name: team.name, abbr: team.abbr, colors: team.colors, style: team.style, players, iq };

}

/**
 * Exhibition or career game.
 *
 * @param {Object} o
 * @param {string} o.mode - Key of MODES.
 * @param {Object} o.home - Team data for side 0.
 * @param {Object} o.away - Team data for side 1.
 * @param {?Object} [o.hero] - Player profile controlled by the user.
 * @param {string} [o.difficulty]
 * @param {number} [o.periodMinutes]
 * @param {number} [o.seed]
 * @return {Object}
 */
export function gameConfig( o ) {

	const mode = MODES[ o.mode ], diff = DIFFICULTIES[ o.difficulty || 'pro' ];
	const home = ( o.homePlayers || teamRoster( o.home, mode.size, o.homeBump || 0 ) ).slice( 0, mode.size );
	const away = ( o.awayPlayers || teamRoster( o.away, mode.size, o.awayBump || 0 ) ).slice( 0, mode.size );
	let slot = 0;

	if ( o.hero ) {

		// The user takes the slot of their own position.
		const order = [ 'PG', 'SG', 'SF', 'PF', 'C' ];
		slot = mode.size === 5 ? order.indexOf( o.hero.position ) : mode.size === 1 ? 0 : mode.size === 2 ? ( [ 'PF', 'C' ].includes( o.hero.position ) ? 1 : 0 ) : { PG: 0, SG: 0, SF: 1, PF: 2, C: 2 }[ o.hero.position ];
		home[ slot ] = o.hero;

	}

	return {
		mode: o.mode, rules: 'game', half: mode.half,
		teams: [ side( o.home, home, Math.max( 0.55, diff.iq ) ), side( o.away, away, diff.iq ) ],
		points: mode.half ? { two: 1, three: 2 } : { two: 2, three: 3 },
		shotClock: mode.shotClock, shotClockReset: mode.half ? 8 : 14,
		targetScore: o.target || mode.target || 0, winBy: 1,
		periods: 4, periodLength: ( o.periodMinutes || 3 ) * 60,
		clearBall: mode.half, makeItTakeIt: false, freeThrows: ! mode.half, bonusAfter: 4, goaltending: true, fouls: true,
		difficulty: diff.iq, leniency: diff.leniency * ( o.leniency || 1 ),
		user: o.spectate ? null : { team: 0, slot, lock: o.lock !== undefined ? o.lock : !! o.hero },
		seed: o.seed || 1, firstBall: o.firstBall
	};

}

function soloTeams( hero, team, mates, rivals ) {

	const make = ( n, t ) => teamRoster( t, Math.max( 3, n ) ).slice( 0, n );
	const teams = [ side( team, [ hero, ...make( mates + 1, team ).slice( 1 ) ], 0.7 ) ];
	const other = Object.assign( {}, team, { id: 'coach', name: 'Practice squad', abbr: 'PRC', colors: { primary: '#d9d4c8', secondary: '#2a2f33', accent: '#8a8d8f' } } );
	teams.push( side( other, rivals ? make( rivals, Object.assign( {}, team, { id: team.id + '-squad', seed: team.seed + 9 } ) ) : [], 0.55 ) );
	return teams;

}

const SOLO = {
	half: true, points: { two: 2, three: 3 }, freeThrows: false, goaltending: false, clearBall: false, targetScore: 0,
	periods: 1, periodLength: 0, shotClock: 0, shotClockReset: 0, bonusAfter: 99
};

export function practiceConfig( o ) {

	const diff = DIFFICULTIES[ o.difficulty || 'pro' ];
	return Object.assign( {}, SOLO, {
		mode: 'practice', rules: 'practice', teams: soloTeams( o.hero, o.team, 0, o.defender ? 1 : 0 ), difficulty: diff.iq, leniency: diff.leniency,
		user: { team: 0, slot: 0, lock: true }, seed: o.seed || 1, fouls: false
	} );

}

export function contestConfig( o ) {

	const diff = DIFFICULTIES[ o.difficulty || 'pro' ];
	return Object.assign( {}, SOLO, {
		mode: 'contest', rules: 'contest', teams: soloTeams( o.hero, o.team, 0, 0 ), difficulty: diff.iq, leniency: diff.leniency,
		user: o.spectate ? null : { team: 0, slot: 0, lock: true }, seed: o.seed || 1, fouls: false
	} );

}

export function drillConfig( o ) {

	const diff = DIFFICULTIES[ o.difficulty || 'pro' ];
	return Object.assign( {}, SOLO, {
		mode: 'drill', rules: 'drill', drill: o.drill, teams: soloTeams( o.hero, o.team, o.spec.mates || 0, o.spec.opponents || 0 ),
		difficulty: Math.min( 0.7, diff.iq ), leniency: diff.leniency * 1.1, user: o.spectate ? null : { team: 0, slot: 0, lock: true }, seed: o.seed || 1, fouls: true, shotClock: 14
	} );

}

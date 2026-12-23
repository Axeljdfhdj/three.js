import { clamp } from '../core/math.js';
import { startingAttributes } from '../sim/Attributes.js';
import { addResult, emptyStandings, ranking, roundRobin, simulateScore, streamFor } from './League.js';
import { CHAPTERS, OBJECTIVES, PICKUP, POSITION_OBJECTIVES, STYLE_OBJECTIVES, careerTeam, coachOf, tierTeams } from './Story.js';
import { addTotals, addXp, emptyTotals, gradeFor, performance } from './Progress.js';

// Career rules. A career is plain data so it can be saved as JSON; every function
// here takes that data, changes it and returns what the interface should show.

const PRO_BUMP = 0.015; // the league gets a little better every season

export function startCareer( hero, seed, minutes = 2 ) {

	hero.attrs = startingAttributes( hero, 0.22 );
	const c = {
		seed, minutes, chapter: 0, season: 1, teamId: PICKUP.id, trust: 40, reputation: 0,
		xp: 0, level: 1, sp: 12,
		schedule: [], standings: null, bracket: null, series: null, offers: [], phase: 'play', // play | offers
		seasonTotals: emptyTotals(), log: [], titles: [], news: [], counter: 0, winsInRow: 0
	};
	c.schedule = [
		game( c, 'cage', { mode: '1v1', label: 'Pickup, one on one' } ),
		game( c, 'pier', { mode: '2v2', label: 'Pickup, two on two' } ),
		game( c, 'rooks', { mode: '3v3', label: 'Pickup, three on three' } )
	];
	tell( c, 'You walk onto the Dyer Street court with your own ball. Old Reggie nods at you.' );
	return c;

}

function tell( c, line ) {

	c.news.unshift( line );
	c.news.length = Math.min( c.news.length, 8 );

}

function game( c, opponent, o ) {

	return Object.assign( { id: ++ c.counter, type: 'game', opponent, mode: '5v5', stage: 'regular', result: null }, o );

}

function drill( c, name ) {

	return { id: ++ c.counter, type: 'drill', drill: name, label: 'Training', result: null };

}

export function chapterOf( c ) {

	return CHAPTERS[ c.chapter ];

}

export function nextEvent( c ) {

	return c.phase === 'play' ? c.schedule.find( e => ! e.result ) || null : null;

}

/** Opponents improve with the seasons; tournament guests from a lower tier play up. */
export function opponentBump( c, team ) {

	const tier = chapterOf( c ).tier;
	return ( c.chapter === 4 ? Math.min( 0.12, ( c.season - 1 ) * PRO_BUMP ) : 0 ) + Math.max( 0, tier - team.tier ) * 0.07;

}

export function venueFor( c, e ) {

	return e.stage === 'championship' ? 'finals' : e.stage === 'semi' && c.chapter === 4 ? 'arena' : chapterOf( c ).venue;

}

/** Two goals from the coach, fixed for the event so they can be read before the game. */
export function objectivesFor( c, hero, e ) {

	if ( e.type !== 'game' ) return [];
	const rng = streamFor( c, `obj${ e.id }` ), coach = coachOf( careerTeam( c.teamId ) );
	const first = rng.pick( e.mode === '1v1' ? [ 'percent', 'care', 'stops' ] : STYLE_OBJECTIVES[ coach.style ] );
	const second = rng.pick( ( e.mode === '1v1' ? [ 'reb', 'contests' ] : POSITION_OBJECTIVES[ hero.position ] ).filter( k => k !== first ) );
	const scale = e.mode === '5v5' ? c.minutes * 4 / 12 : { '1v1': 0.9, '2v2': 0.8, '3v3': 0.75 }[ e.mode ];

	return [ first, second ].map( key => {

		const o = OBJECTIVES[ key ];
		let target = o.fixed !== undefined ? o.fixed : Math.max( 1, Math.round( o.per * scale * ( key === 'pts' && e.mode !== '5v5' ? 0.62 : 1 ) ) );
		if ( key === 'tpm' && hero.attrs.shooting < 55 ) target = 1;
		return { key, target, text: o.text( target ) };

	} );

}

export function checkObjective( o, stats ) {

	const spec = OBJECTIVES[ o.key ], v = spec.value( stats );
	return spec.most ? v <= o.target : v >= o.target;

}

/** Reputation in one number, trust in another: what a scout and a coach think of you. */
function reward( c, ratio, won, met ) {

	const xp = Math.round( clamp( ratio, 0.2, 2.2 ) * 70 + ( won ? 50 : 0 ) + met * 25 );
	const sp = Math.round( 5 + clamp( ratio, 0, 1.8 ) * 6 ) + ( won ? 3 : 0 ) + met * 2;
	const rep = Math.round( clamp( ratio, 0, 2 ) * 9 ) + ( won ? 13 : 3 );
	const trust = met * 5 + ( won ? 3 : - 1 ) + Math.round( ( clamp( ratio, 0, 2 ) - 0.8 ) * 5 );
	c.sp += sp;
	c.reputation += rep;
	c.trust = clamp( c.trust + trust, 0, 100 );
	const levels = addXp( c, xp );
	return { xp, sp: sp + levels * 6, rep, trust, levels };

}

/**
 * Applies a finished game.
 *
 * @param {Object} save
 * @param {Object} e - The schedule entry that was played.
 * @param {Object} summary - From `summarize`.
 * @return {Object} Report for the results screen.
 */
export function finishGame( save, e, summary ) {

	const c = save.career, hero = save.hero, u = summary.user;
	const stats = summary.teams[ u.team ].players[ u.slot ].stats;
	const [ mine, theirs ] = u.team === 0 ? summary.score : [ summary.score[ 1 ], summary.score[ 0 ] ];
	const ratio = performance( summary, stats ), grade = gradeFor( ratio );
	const objectives = objectivesFor( c, hero, e ).map( o => Object.assign( { met: checkObjective( o, stats ) }, o ) );
	const gains = reward( c, ratio, summary.won, objectives.filter( o => o.met ).length );
	e.result = { won: summary.won, score: [ mine, theirs ], grade };
	c.winsInRow = summary.won ? c.winsInRow + 1 : 0;
	addTotals( c.seasonTotals, stats, summary.won );
	const report = Object.assign( { grade, ratio, objectives, news: [], title: null }, gains );
	report.news = advance( save, e, report );
	for ( const line of report.news.slice().reverse() ) tell( c, line );
	return report;

}

/** Applies a finished training session. `medal` is 0 to 3. */
export function finishDrill( save, e, result ) {

	const c = save.career, gains = reward( c, 0.35 + result.medal * 0.4, result.medal >= 2, 0 );
	e.result = { medal: result.medal, value: result.value };
	const report = Object.assign( { medal: result.medal, news: [] }, gains );
	report.news = advance( save, e, report );
	for ( const line of report.news.slice().reverse() ) tell( c, line );
	return report;

}

// ---------------------------------------------------------------- what happens next

function advance( save, e, report ) {

	return [ streets, academy, school, amateur, pro ][ save.career.chapter ]( save, e, report );

}

function streets( save, e ) {

	const c = save.career, news = [];
	if ( e.result.won ) news.push( `You beat the ${ careerTeam( e.opponent ).nick }. People on the fence noticed.` );
	else news.push( `The ${ careerTeam( e.opponent ).nick } got you this time. Reggie tells you to come back tomorrow.` );
	if ( nextEvent( c ) ) return news;
	const won = c.schedule.some( x => x.type === 'game' && x.result.won );

	if ( c.reputation >= CHAPTERS[ 0 ].goal && won ) {

		news.push( 'Academy scouts were at the last game. You have offers.' );
		makeOffers( save, 2, 3 );

	} else {

		const rng = streamFor( c, `again${ c.counter }` );
		c.schedule.push( game( c, rng.pick( [ 'cage', 'pier', 'rooks' ] ), { mode: rng.pick( [ '1v1', '2v2', '3v3' ] ), label: 'Run it back' } ) );

	}

	return news;

}

function academy( save, e, report ) {

	const c = save.career, news = [];
	if ( e.type === 'drill' ) news.push( [ 'Coach wants more from you in training.', 'A solid session. Coach writes something down.', 'Strong work in training.', 'Best session of the week. Coach stopped practice to point at you.' ][ e.result.medal ] );
	else news.push( e.result.won ? `Scrimmage won, graded ${ report.grade }.` : `Scrimmage lost, graded ${ report.grade }.` );
	if ( nextEvent( c ) ) return news;

	if ( c.reputation >= CHAPTERS[ 1 ].goal ) {

		news.push( 'School programs have been calling the academy about you.' );
		makeOffers( save, 3, c.trust > 60 ? 4 : 3 );

	} else {

		const rivals = tierTeams( 2 ).filter( t => t.id !== c.teamId );
		news.push( 'The schools want to see more. One extra session and another scrimmage.' );
		c.schedule.push( drill( c, streamFor( c, `d${ c.counter }` ).pick( drillsFor( save.hero ) ) ), game( c, streamFor( c, `g${ c.counter }` ).pick( rivals ).id, { mode: '3v3', label: 'Extra scrimmage' } ) );

	}

	return news;

}

/** Plays the rest of a league round. */
function settleRound( c, e ) {

	const [ mine, theirs ] = e.result.score, rng = streamFor( c, `round${ c.season }-${ e.id }` );
	addResult( c.standings, c.teamId, e.opponent, mine, theirs );

	for ( const [ a, b ] of e.others || [] ) {

		const [ sa, sb ] = simulateScore( rng, careerTeam( a ).level, careerTeam( b ).level, c.minutes );
		addResult( c.standings, a, b, sa, sb );

	}

}

function school( save, e ) {

	const c = save.career, news = [], mates = careerTeam( c.teamId );

	if ( e.stage === 'regular' ) {

		settleRound( c, e );
		if ( nextEvent( c ) ) return news;
		const order = ranking( c.standings ), place = order.indexOf( c.teamId );

		if ( place < 2 ) {

			news.push( `${ mates.name } finish ${ ordinal( place + 1 ) } and play for the school title.` );
			c.schedule.push( game( c, order[ place === 0 ? 1 : 0 ], { label: 'School final', stage: 'final' } ) );
			return news;

		}

		news.push( `${ mates.name } finish ${ ordinal( place + 1 ) }. The season is over.` );

	} else if ( e.result.won ) {

		news.push( `School champions! The whole of ${ mates.city } is in the gym.` );
		c.titles.push( { name: 'School champion', season: c.season } );
		c.reputation += 25;

	} else news.push( 'Beaten in the final, but every club scout in town saw it.' );

	if ( c.reputation >= CHAPTERS[ 2 ].goal ) {

		news.push( 'Amateur clubs want to sign you for the circuit.' );
		makeOffers( save, 4, c.trust > 60 ? 4 : 3 );

	} else {

		news.push( 'No club is ready to commit yet. You return for another school season.' );
		nextSeason( save );

	}

	return news;

}

function amateur( save, e ) {

	const c = save.career, news = [], b = c.bracket, rng = streamFor( c, `cup${ c.season }-${ b.round }` );
	const [ mine, theirs ] = e.result.score, next = [];

	for ( const m of b.rounds[ b.round ] ) {

		if ( m.a === c.teamId || m.b === c.teamId ) m.score = m.a === c.teamId ? [ mine, theirs ] : [ theirs, mine ];
		else {

			const A = careerTeam( m.a ), B = careerTeam( m.b );
			m.score = simulateScore( rng, A.level + opponentBump( c, A ), B.level + opponentBump( c, B ), c.minutes );

		}

		next.push( m.score[ 0 ] > m.score[ 1 ] ? m.a : m.b );

	}

	if ( next.length > 1 ) {

		const round = [];
		for ( let i = 0; i < next.length; i += 2 ) round.push( { a: next[ i ], b: next[ i + 1 ], score: null } );
		b.rounds.push( round );
		b.round ++;

	} else b.winner = next[ 0 ];

	if ( e.result.won && ! b.winner ) {

		const m = b.rounds[ b.round ].find( x => x.a === c.teamId || x.b === c.teamId );
		const last = b.rounds[ b.round ].length === 1;
		news.push( last ? 'One game left. Win it and the circuit is yours.' : 'Through to the semifinal.' );
		c.schedule.push( game( c, m.a === c.teamId ? m.b : m.a, { label: last ? 'Circuit final' : 'Semifinal', stage: last ? 'final' : 'semi' } ) );
		return news;

	}

	// Finish the bracket so it can be shown.
	while ( ! b.winner ) {

		const round = b.rounds[ b.round ], through = [];

		for ( const m of round ) {

			const A = careerTeam( m.a ), B = careerTeam( m.b );
			m.score = simulateScore( rng, A.level + opponentBump( c, A ), B.level + opponentBump( c, B ), c.minutes );
			through.push( m.score[ 0 ] > m.score[ 1 ] ? m.a : m.b );

		}

		if ( through.length === 1 ) b.winner = through[ 0 ];
		else {

			const following = [];
			for ( let i = 0; i < through.length; i += 2 ) following.push( { a: through[ i ], b: through[ i + 1 ], score: null } );
			b.rounds.push( following );
			b.round ++;

		}

	}

	const champion = b.winner === c.teamId, final = e.stage === 'final';

	if ( champion ) {

		news.push( 'Circuit champions! Your phone does not stop ringing.' );
		c.titles.push( { name: 'Circuit champion', season: c.season } );
		c.reputation += 30;

	} else news.push( `Out in the ${ final ? 'final' : e.stage === 'semi' ? 'semifinal' : 'first round' }. ${ careerTeam( b.winner ).name } win the circuit.` );

	if ( champion || c.reputation >= CHAPTERS[ 3 ].goal ) {

		news.push( 'Professional clubs put contracts on the table.' );
		makeOffers( save, 5, champion || c.trust > 70 ? 4 : 3 );

	} else {

		news.push( 'The pros are watching but not calling. The next tournament is in a month.' );
		nextSeason( save );

	}

	return news;

}

function pro( save, e, report ) {

	const c = save.career, news = [], mates = careerTeam( c.teamId );

	if ( e.stage === 'regular' ) {

		settleRound( c, e );
		if ( nextEvent( c ) ) return news;
		const order = ranking( c.standings ), place = order.indexOf( c.teamId );

		if ( place < 4 ) {

			news.push( `${ mates.name } finish ${ ordinal( place + 1 ) } and reach the playoffs.` );
			c.bracket = { round: 0, rounds: [[ { a: order[ 0 ], b: order[ 3 ], score: null }, { a: order[ 1 ], b: order[ 2 ], score: null } ]], winner: null };
			c.schedule.push( game( c, order[ 3 - place ], { label: 'League semifinal', stage: 'semi' } ) );
			return news;

		}

		news.push( `${ mates.name } finish ${ ordinal( place + 1 ) } and miss the playoffs.` );

	} else if ( e.stage === 'semi' ) {

		const rng = streamFor( c, `semi${ c.season }` ), through = [];

		for ( const m of c.bracket.rounds[ 0 ] ) {

			if ( m.a === c.teamId ) m.score = e.result.score.slice();
			else if ( m.b === c.teamId ) m.score = e.result.score.slice().reverse();
			else m.score = simulateScore( rng, careerTeam( m.a ).level, careerTeam( m.b ).level, c.minutes );
			through.push( m.score[ 0 ] > m.score[ 1 ] ? m.a : m.b );

		}

		c.bracket.rounds.push( [ { a: through[ 0 ], b: through[ 1 ], score: [ 0, 0 ] } ] );
		c.bracket.round = 1;

		if ( e.result.won ) {

			const rival = through[ 0 ] === c.teamId ? through[ 1 ] : through[ 0 ];
			news.push( 'You are going to the championship. Best of three.' );
			c.series = { rival, wins: 0, losses: 0 };
			c.schedule.push( game( c, rival, { label: 'Championship game 1', stage: 'championship' } ) );
			return news;

		}

		c.bracket.winner = through[ simulateScore( rng, careerTeam( through[ 0 ] ).level, careerTeam( through[ 1 ] ).level, 3 ).reduce( ( a, b ) => a > b ? 0 : 1 ) ];
		news.push( 'Season over in the semifinal.' );

	} else {

		const s = c.series, m = c.bracket.rounds[ 1 ][ 0 ];
		if ( e.result.won ) s.wins ++;
		else s.losses ++;
		m.score = m.a === c.teamId ? [ s.wins, s.losses ] : [ s.losses, s.wins ];

		if ( s.wins < 2 && s.losses < 2 ) {

			news.push( s.wins === s.losses ? 'The series is level. One game for the title.' : s.wins ? 'One win from the title.' : 'Backs to the wall. Win or go home.' );
			c.schedule.push( game( c, s.rival, { label: `Championship game ${ s.wins + s.losses + 1 }`, stage: 'championship' } ) );
			return news;

		}

		c.bracket.winner = s.wins === 2 ? c.teamId : s.rival;

		if ( s.wins === 2 ) {

			news.push( `League champions! ${ mates.name } lift the trophy.` );
			c.titles.push( { name: 'League champion', season: c.season } );
			c.reputation += 50;
			report.title = 'League champions';

		} else news.push( `${ careerTeam( s.rival ).name } take the title. It hurts.` );

	}

	news.push( 'Contracts are up. Stay or listen to other clubs.' );
	makeOffers( save, 5, 3, true );
	return news;

}

function ordinal( n ) {

	return n + ( [ 'th', 'st', 'nd', 'rd' ][ n ] || 'th' );

}

// ---------------------------------------------------------------- teams and seasons

/** Better reputation and trust attract stronger teams. */
function makeOffers( save, tier, count, renew = false ) {

	const c = save.career, rng = streamFor( c, `offers${ tier }-${ c.season }` );
	const teams = tierTeams( tier ).filter( t => t.id !== c.teamId ).sort( ( a, b ) => a.level - b.level );
	const pull = clamp( ( c.reputation - CHAPTERS[ c.chapter ].goal ) / 120 + c.trust / 250, 0, 1 );
	const picked = [];

	while ( picked.length < Math.min( count, teams.length ) ) {

		const at = clamp( Math.round( ( pull * 0.7 + rng.range( 0, 0.55 ) ) * ( teams.length - 1 ) ), 0, teams.length - 1 );
		picked.push( teams.splice( at, 1 )[ 0 ].id );

	}

	c.offers = ( renew ? [ c.teamId ] : [] ).concat( picked ).map( id => {

		const t = careerTeam( id );
		return { teamId: id, tier, bonus: Math.round( 8 + ( 1 - pull ) * 4 + ( 0.85 - t.level ) * 14 + ( id === c.teamId ? c.trust / 20 : 0 ) ) };

	} );
	c.phase = 'offers';

}

export function drillsFor( hero ) {

	return { PG: [ 'handles', 'passing', 'pickroll' ], SG: [ 'shooting', 'handles', 'defense' ], SF: [ 'shooting', 'finishing', 'defense' ], PF: [ 'rebounding', 'finishing', 'defense' ], C: [ 'rebounding', 'finishing', 'defense' ] }[ hero.position ];

}

/** Signs with a team and builds the next stretch of the career. */
export function acceptOffer( save, teamId ) {

	const c = save.career, offer = c.offers.find( o => o.teamId === teamId );
	if ( ! offer ) return false;
	const moved = offer.tier !== chapterOf( c ).tier, stayed = teamId === c.teamId;
	closeLog( c );
	c.sp += offer.bonus;
	c.teamId = teamId;
	c.offers = [];
	c.phase = 'play';
	c.trust = stayed ? c.trust : 40;

	if ( moved ) {

		c.chapter ++;
		c.season = 1;

	} else c.season ++;

	const t = careerTeam( teamId );
	tell( c, stayed ? `You sign a new deal with ${ t.name }.` : `You join ${ t.name }. Coach ${ coachOf( t ).name.split( ' ' ).pop() } hands you a jersey.` );
	buildSchedule( save );
	return true;

}

function closeLog( c ) {

	if ( c.seasonTotals.games ) c.log.push( { chapter: c.chapter, season: c.season, teamId: c.teamId, totals: c.seasonTotals } );
	c.seasonTotals = emptyTotals();

}

function nextSeason( save ) {

	const c = save.career;
	closeLog( c );
	c.season ++;
	buildSchedule( save );

}

function buildSchedule( save ) {

	const c = save.career, rng = streamFor( c, `season${ c.chapter }-${ c.season }` );
	c.standings = c.bracket = c.series = null;
	c.schedule = [];

	if ( c.chapter === 1 ) {

		const rivals = rng.shuffle( tierTeams( 2 ).filter( t => t.id !== c.teamId ) ), d = drillsFor( save.hero );
		c.schedule = [
			drill( c, d[ 0 ] ), game( c, rivals[ 0 ].id, { mode: '3v3', label: 'Scrimmage' } ), drill( c, d[ 1 ] ),
			game( c, rivals[ 1 ].id, { mode: '3v3', label: 'Scrimmage' } ), drill( c, d[ 2 ] ), game( c, rivals[ 0 ].id, { label: 'Showcase game' } )
		];
		return;

	}

	if ( c.chapter === 2 || c.chapter === 4 ) {

		const ids = rng.shuffle( tierTeams( chapterOf( c ).tier ).map( t => t.id ) );
		c.standings = emptyStandings( ids );
		c.schedule = roundRobin( ids ).map( ( round, i ) => {

			const mine = round.find( m => m.includes( c.teamId ) );
			return game( c, mine[ 0 ] === c.teamId ? mine[ 1 ] : mine[ 0 ], { label: `Round ${ i + 1 }`, others: round.filter( m => m !== mine ) } );

		} );
		return;

	}

	const guests = rng.shuffle( tierTeams( 3 ).slice() ).slice( 0, 2 );
	const ids = rng.shuffle( tierTeams( 4 ).concat( guests ).map( t => t.id ) ), round = [];
	for ( let i = 0; i < 8; i += 2 ) round.push( { a: ids[ i ], b: ids[ i + 1 ], score: null } );
	c.bracket = { round: 0, rounds: [ round ], winner: null };
	const m = round.find( x => x.a === c.teamId || x.b === c.teamId );
	c.schedule = [ game( c, m.a === c.teamId ? m.b : m.a, { label: 'Quarterfinal', stage: 'quarter' } ) ];

}

/** Parameters for the match behind a schedule entry. */
export function matchSetup( save, e ) {

	const c = save.career, home = careerTeam( c.teamId );
	if ( e.type === 'drill' ) return { type: 'drill', drill: e.drill, home, venue: 'academy' };
	const away = careerTeam( e.opponent );
	// Pickup opponents take it easier one on one, where a newcomer has no help.
	const ease = c.chapter === 0 ? { '1v1': 0.14, '2v2': 0.04 }[ e.mode ] || 0 : 0;
	return { type: 'game', mode: e.mode, home, away, venue: venueFor( c, e ), awayBump: opponentBump( c, away ) - ease, periodMinutes: c.minutes, seed: streamFor( c, `game${ e.id }` ).int( 1, 1e6 ) };

}

export { ranking };

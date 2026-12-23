/**
 * Achievements. `test` receives { save, summary, stats, event, report, drill, contest };
 * anything that does not apply to the moment is undefined.
 */
export const ACHIEVEMENTS = [
	{ id: 'first', title: 'On the board', text: 'Win any game', test: x => x.summary && x.summary.won },
	{ id: 'ones', title: 'King of the court', text: 'Win a 1v1 without letting the opponent reach 5', test: x => x.summary && x.summary.won && x.summary.mode === '1v1' && x.summary.score[ 1 ] < 5 },
	{ id: 'every', title: 'Any size', text: 'Win in 1v1, 2v2, 3v3 and 5v5', test: x => [ '1v1', '2v2', '3v3', '5v5' ].every( m => x.save.records.modes[ m ] && x.save.records.modes[ m ].won > 0 ) },
	{ id: 'green', title: 'In rhythm', text: 'Release 5 perfect shots in one game', test: x => x.stats && x.stats.perfect >= 5 },
	{ id: 'range', title: 'Deep water', text: 'Make 5 threes in one game', test: x => x.stats && x.stats.tpm >= 5 },
	{ id: 'dunk', title: 'Above the rim', text: 'Dunk in a game', test: x => x.stats && x.stats.dunks > 0 },
	{ id: 'dunks', title: 'Rim check', text: 'Dunk 50 times in total', test: x => x.save.totals.dunks >= 50 },
	{ id: 'dimes', title: 'Table setter', text: 'Record 6 assists in one game', test: x => x.stats && x.stats.ast >= 6 },
	{ id: 'glass', title: 'Window cleaner', text: 'Grab 10 rebounds in one game', test: x => x.stats && x.stats.reb >= 10 },
	{ id: 'wall', title: 'No entry', text: 'Block 3 shots in one game', test: x => x.stats && x.stats.blk >= 3 },
	{ id: 'thief', title: 'Quick hands', text: 'Make 4 steals in one game', test: x => x.stats && x.stats.stl >= 4 },
	{ id: 'ankles', title: 'Mind the floor', text: 'Put a defender on their heels twice in one game', test: x => x.stats && x.stats.ankles >= 2 },
	{ id: 'clean', title: 'Safe hands', text: 'Win a 5v5 with no turnovers', test: x => x.stats && x.summary.won && x.summary.mode === '5v5' && x.stats.tov === 0 },
	{ id: 'double', title: 'Double-double', text: 'Reach 10 in two of points, rebounds and assists', test: x => x.stats && [ x.stats.pts, x.stats.reb, x.stats.ast ].filter( v => v >= 10 ).length > 1 },
	{ id: 'legend', title: 'Top table', text: 'Win on Legend difficulty', test: x => x.summary && x.summary.won && x.summary.difficulty >= 1 },
	{ id: 'streak', title: 'Automatic', text: 'Make 10 in a row in the practice gym', test: x => x.save.records.streak >= 10 },
	{ id: 'contest', title: 'Rack em up', text: 'Score 20 in the three-point contest', test: x => x.save.records.contest >= 20 },
	{ id: 'gold', title: 'Gold standard', text: 'Win a gold medal in the academy', test: x => Object.values( x.save.records.drills ).some( d => d.medal >= 3 ) },
	{ id: 'graduate', title: 'Graduate', text: 'Earn a medal in every academy drill', test: x => Object.values( x.save.records.drills ).filter( d => d.medal > 0 ).length >= 7 },
	{ id: 'signed', title: 'Discovered', text: 'Join an academy in career mode', test: x => x.save.career && x.save.career.chapter >= 1 },
	{ id: 'school', title: 'Banner in the gym', text: 'Win the school title', test: x => title( x, 'School champion' ) },
	{ id: 'circuit', title: 'Bracket buster', text: 'Win the amateur circuit', test: x => title( x, 'Circuit champion' ) },
	{ id: 'pro', title: 'Paid to play', text: 'Sign with a professional club', test: x => x.save.career && x.save.career.chapter >= 4 },
	{ id: 'champion', title: 'Champion', text: 'Win the Continental League', test: x => title( x, 'League champion' ) },
	{ id: 'dynasty', title: 'Dynasty', text: 'Win the league three times', test: x => x.save.career && x.save.career.titles.filter( t => t.name === 'League champion' ).length >= 3 }
];

function title( x, name ) {

	return x.save.career && x.save.career.titles.some( t => t.name === name );

}

/** Unlocks whatever is newly earned and returns those entries. */
export function unlock( context, now = Date.now() ) {

	const earned = context.save.achievements, fresh = [];

	for ( const a of ACHIEVEMENTS ) {

		if ( earned[ a.id ] || ! a.test( context ) ) continue;
		earned[ a.id ] = now;
		fresh.push( a );
		if ( context.save.career ) context.save.career.sp += 3;

	}

	return fresh;

}

import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/Match.js';
import { gameConfig } from '../src/sim/Modes.js';
import { teamById } from '../src/sim/Teams.js';
import { Bot } from './bot.js';

function record( mode, difficulty, games ) {

	let wins = 0, margin = 0;

	for ( let seed = 1; seed <= games; seed ++ ) {

		const m = new Match( gameConfig( { mode, difficulty, home: teamById( 'solara' ), away: teamById( 'kingsport' ), seed } ) ), bot = new Bot( seed * 7 );

		for ( let i = 0; i < 60 * 1200 && ! m.rules.finished; i ++ ) {

			bot.step( m );
			m.step();
			m.events.length = 0;

		}

		assert.ok( m.rules.finished, `${ mode } on ${ difficulty } finishes` );
		const d = m.teams[ 0 ].score - m.teams[ 1 ].score;
		wins += d > 0 ? 1 : 0;
		margin += d / games;

	}

	return { wins, margin };

}

for ( const [ mode, games ] of [[ '1v1', 40 ], [ '2v2', 24 ], [ '3v3', 16 ]] ) {

	test( `${ mode } difficulty matters to an average player`, () => {

		const rookie = record( mode, 'rookie', games ), legend = record( mode, 'legend', games );
		const text = `rookie ${ rookie.wins } of ${ games } by ${ rookie.margin.toFixed( 1 ) }, legend ${ legend.wins } by ${ legend.margin.toFixed( 1 ) }`;
		assert.ok( rookie.wins / games >= 0.4, text );
		assert.ok( rookie.margin > legend.margin + 1, text );
		assert.ok( legend.wins / games <= 0.6, text );

	} );

}

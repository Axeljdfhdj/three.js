import { Match } from '../src/sim/Match.js';
import { gameConfig } from '../src/sim/Modes.js';
import { TEAMS } from '../src/sim/Teams.js';
import { startingAttributes } from '../src/sim/Attributes.js';

export function hero( overrides = {} ) {

	const build = { height: 1.96, wingspan: 2.05, body: 'athletic', position: 'SG', ...overrides };
	return {
		name: 'Test Hero', number: 7, leftHanded: false, shotStyle: 'classic', dribbleStyle: 'control', celebration: 'pump',
		attrs: startingAttributes( build, 0.7 ), look: {}, ...build, ...overrides
	};

}

export function game( mode, options = {} ) {

	return new Match( gameConfig( { mode, home: TEAMS[ 18 ], away: TEAMS[ 21 ], difficulty: 'pro', seed: 3, spectate: ! options.hero, ...options } ) );

}

/** Steps a match, collecting events, until a predicate or a time limit. */
export function run( match, seconds, each = null ) {

	const events = [];

	for ( let i = 0; i < seconds * 60; i ++ ) {

		match.step();
		events.push( ...match.events );
		match.events.length = 0;
		if ( each && each( match, events ) ) break;

	}

	return events;

}

/** Puts a 1v1 match into live play with the hero holding the ball. */
export function liveDuel( options = {} ) {

	const m = game( '1v1', { hero: options.hero || hero(), firstBall: 0, ...options } );
	run( m, 6, x => x.rules.phase === 'live' );
	const u = m.user, d = m.teams[ 1 ].players[ 0 ];
	return { m, u, d };

}

/** Freezes the opponent far away so a single action can be tested. */
export function park( p ) {

	p.outOfGame = true;
	p.place( 1, - 7 );

}

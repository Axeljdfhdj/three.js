import { TEAMS } from '../sim/Teams.js';
import { PICKUP } from '../career/Story.js';
import { startingAttributes, ATTRIBUTES, attributeCaps } from '../sim/Attributes.js';
import { clamp } from '../core/math.js';

/** Points the pickup team at the jersey designed in the creator. */
export function applyKit( hero ) {

	PICKUP.colors = { primary: hero.kit.primary, secondary: hero.kit.secondary, accent: hero.kit.accent };
	PICKUP.pattern = hero.kit.pattern;
	return PICKUP;

}

export const EXHIBITION_TEAMS = [ PICKUP, ...TEAMS ];

export function exhibitionTeam( id ) {

	return EXHIBITION_TEAMS.find( t => t.id === id ) || TEAMS[ 18 ];

}

/**
 * The created player outside career mode. Attributes are raised to the level of the
 * game being played, never lowered, so a new player can enjoy any matchup.
 */
export function exhibitionHero( hero, level ) {

	const scaled = startingAttributes( hero, clamp( level, 0.2, 0.9 ) ), caps = attributeCaps( hero ), attrs = {};
	for ( const a of ATTRIBUTES ) attrs[ a ] = Math.min( caps[ a ], Math.max( hero.attrs[ a ], scaled[ a ] ) );
	return Object.assign( {}, hero, { attrs } );

}

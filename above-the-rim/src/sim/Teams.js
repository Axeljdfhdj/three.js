import { Random, clamp, lerp } from '../core/math.js';
import { ATTRIBUTES, HEIGHT_RANGE, POSITIONS, attributeCaps, overall, startingAttributes } from './Attributes.js';
import { SHOT_STYLES } from './ShotModel.js';
import { DRIBBLE_STYLES } from './Moves.js';

// Fictional clubs, courts and people. Players are generated from a seed, so a
// team always has the same roster.

const FIRST = [ 'Amari', 'Bastian', 'Caleb', 'Dario', 'Emeka', 'Felix', 'Goran', 'Hugo', 'Idris', 'Jonah', 'Kofi', 'Luka', 'Malik', 'Niko', 'Omari', 'Pavel', 'Quincy', 'Rafael', 'Soren', 'Tobias', 'Umar', 'Viktor', 'Wendell', 'Xavi', 'Yusuf', 'Zane', 'Andre', 'Bruno', 'Cyrus', 'Desmond', 'Elias', 'Femi', 'Gideon', 'Hakeem', 'Isaac', 'Joaquin' ];
const LAST = [ 'Abara', 'Bellweather', 'Castellan', 'Drummer', 'Eastlake', 'Fontaine', 'Grady', 'Hollis', 'Ivanic', 'Juno', 'Kestrel', 'Lockhart', 'Marchetti', 'Nakamura', 'Okoro', 'Pemberton', 'Quarles', 'Rowntree', 'Salazar', 'Thibault', 'Underhill', 'Vasquez', 'Whitlock', 'Yarrow', 'Zielinski', 'Ashdown', 'Barrow', 'Crane', 'Dunmore', 'Ekwueme', 'Farrow', 'Greaves' ];

export const SKIN_TONES = [ '#f0c8a4', '#e0ac7e', '#c68a5a', '#a56a3e', '#7f4c2a', '#5c3420', '#432417' ];
export const HAIR_STYLES = [ 'buzz', 'fade', 'afro', 'flat', 'curls', 'braids', 'bun', 'bald' ];
export const HAIR_COLORS = [ '#17120f', '#2b1c13', '#4a2e1a', '#7a4d24', '#b98a4a', '#d8d2c8', '#b5432b', '#2f5f8a' ];
export const CELEBRATIONS = {
	pump: 'Fist pump', wings: 'Spread wings', crown: 'Crown', drum: 'Heartbeat', sky: 'To the sky', shoulders: 'Shoulder brush'
};

function pick( rng, obj ) {

	return rng.pick( Object.keys( obj ) );

}

/** Creates a believable player for a position and level ( 0 - 1 ). */
export function generatePlayer( rng, position, level, number ) {

	const [ lo, hi ] = HEIGHT_RANGE[ position ];
	const height = Math.round( clamp( lerp( lo, hi, 0.5 + rng.gauss() * 0.2 ), lo, hi ) * 100 ) / 100;
	const wingspan = Math.round( height * rng.range( 1.0, 1.09 ) * 100 ) / 100;
	const body = rng.weighted( position === 'C' || position === 'PF' ? [[ 'power', 2 ], [ 'athletic', 2 ], [ 'slim', 0.6 ]] : [[ 'slim', 1.5 ], [ 'athletic', 2 ], [ 'power', 0.5 ]] );
	const build = { height, wingspan, body, position };
	const caps = attributeCaps( build );
	const attrs = startingAttributes( build, level );

	// Give everyone something they do well and something they do badly.
	for ( const a of ATTRIBUTES ) attrs[ a ] = Math.round( clamp( attrs[ a ] + rng.gauss() * 6, 28, caps[ a ] ) );
	const star = rng.pick( ATTRIBUTES );
	attrs[ star ] = Math.round( clamp( attrs[ star ] + 9, 28, caps[ star ] ) );

	return {
		name: `${ rng.pick( FIRST ) } ${ rng.pick( LAST ) }`,
		number, position, height, wingspan, body, attrs,
		leftHanded: rng.chance( 0.14 ),
		shotStyle: pick( rng, SHOT_STYLES ),
		dribbleStyle: pick( rng, DRIBBLE_STYLES ),
		celebration: pick( rng, CELEBRATIONS ),
		look: {
			skin: rng.pick( SKIN_TONES ), hair: rng.pick( HAIR_STYLES ), hairColor: rng.pick( HAIR_COLORS.slice( 0, 4 ) ),
			beard: rng.chance( 0.4 ), headband: rng.chance( 0.22 ), sleeve: rng.chance( 0.25 ), shoes: rng.pick( [ '#f4f1ea', '#16181c', null ] )
		}
	};

}

const TEAM_DATA = [
	// id, city, nickname, abbr, primary, secondary, accent, style, tier, level
	[ 'cage', 'Dyer Street', 'Regulars', 'DYR', '#b8402a', '#f2e9da', '#1d1a18', 'stars', 1, 0.3 ],
	[ 'pier', 'Pier Nine', 'Runners', 'P9R', '#1f6f78', '#f5efe2', '#e8b04b', 'pressure', 1, 0.34 ],
	[ 'rooks', 'Halsey Park', 'Rooks', 'HPR', '#4b3a63', '#efe7f2', '#d9d2c0', 'balanced', 1, 0.38 ],
	[ 'foundry', 'Foundry', 'Academy', 'FDY', '#8a8d8f', '#20262b', '#e2562f', 'balanced', 2, 0.42 ],
	[ 'northgate', 'Northgate', 'Academy', 'NGA', '#24583f', '#f1ecdf', '#c9a24a', 'pickroll', 2, 0.44 ],
	[ 'lakeside', 'Lakeside', 'Academy', 'LKS', '#3c7fb0', '#f4f4ef', '#12303f', 'spacing', 2, 0.46 ],
	[ 'marlow', 'Marlow High', 'Herons', 'MAR', '#2f6d6a', '#f3eee0', '#e0752d', 'balanced', 3, 0.46 ],
	[ 'stbrand', 'Saint Brandon', 'Bells', 'STB', '#7b1f2b', '#f6efe4', '#d6b25e', 'inside', 3, 0.47 ],
	[ 'westfall', 'Westfall', 'Lanterns', 'WST', '#d9952b', '#1f2326', '#f6f0e2', 'spacing', 3, 0.48 ],
	[ 'eastmoor', 'Eastmoor', 'Badgers', 'EMR', '#22262b', '#e8e5dc', '#8bb0b8', 'pressure', 3, 0.5 ],
	[ 'holloway', 'Holloway Tech', 'Sparks', 'HOL', '#c1452e', '#f3f0ea', '#2a3340', 'pickroll', 3, 0.5 ],
	[ 'ridge', 'Ridgeview', 'Foxes', 'RDG', '#a6562a', '#f5ebd9', '#2d3b2f', 'stars', 3, 0.49 ],
	[ 'harbor', 'Harbor City', 'Gulls', 'HBR', '#d8dde0', '#1b4a63', '#e8632c', 'spacing', 4, 0.54 ],
	[ 'ironworks', 'Ironworks', 'Five', 'IRN', '#3d4248', '#e9e4d8', '#e8542a', 'inside', 4, 0.56 ],
	[ 'delta', 'Delta', 'Kings', 'DLT', '#5a2d5c', '#f1e9d8', '#cfa84a', 'stars', 4, 0.57 ],
	[ 'summit', 'Summit', 'Select', 'SUM', '#1e5945', '#f4f1e6', '#e6c35a', 'pickroll', 4, 0.58 ],
	[ 'canyon', 'Canyon', 'Collective', 'CYN', '#b5532f', '#f7ead6', '#28464d', 'pressure', 4, 0.56 ],
	[ 'borough', 'Borough', 'Union', 'BRU', '#24304a', '#f1ede2', '#d95a3b', 'balanced', 4, 0.57 ],
	[ 'solara', 'Solara', 'Comets', 'SOL', '#e2622b', '#fbf1e0', '#2b2f36', 'spacing', 5, 0.72 ],
	[ 'kingsport', 'Kingsport', 'Admirals', 'KPT', '#1d3f5e', '#f3efe4', '#d6ab4c', 'pickroll', 5, 0.75 ],
	[ 'montclair', 'Montclair', 'Owls', 'MTC', '#4c4037', '#efe5d2', '#8fb7a5', 'inside', 5, 0.7 ],
	[ 'vesper', 'Vesper', 'Night', 'VSP', '#2c2440', '#ece6f0', '#e4785a', 'stars', 5, 0.78 ],
	[ 'redwater', 'Redwater', 'Archers', 'RDW', '#9c2430', '#f6eee2', '#20252b', 'pressure', 5, 0.73 ],
	[ 'aurora', 'Aurora', 'Stags', 'AUR', '#1f6a5a', '#f1f2ea', '#e9c15f', 'balanced', 5, 0.76 ],
	[ 'cobalt', 'Cobalt Bay', 'Tide', 'CBT', '#2766a8', '#f3f4ef', '#f08a4b', 'spacing', 5, 0.74 ],
	[ 'granite', 'Granite', 'Giants', 'GRN', '#59616a', '#f1ede3', '#c33f2e', 'inside', 5, 0.8 ]
];

export const TEAMS = TEAM_DATA.map( ( t, i ) => ( {
	id: t[ 0 ], city: t[ 1 ], nick: t[ 2 ], name: `${ t[ 1 ] } ${ t[ 2 ] }`, abbr: t[ 3 ],
	colors: { primary: t[ 4 ], secondary: t[ 5 ], accent: t[ 6 ] }, style: t[ 7 ], tier: t[ 8 ], level: t[ 9 ], seed: 1000 + i * 77
} ) );

export function teamById( id ) {

	return TEAMS.find( t => t.id === id );

}

const rosterCache = new Map();

export function teamRoster( team, size = 5, bump = 0 ) {

	const key = `${ team.id }:${ bump.toFixed( 3 ) }`;
	let roster = rosterCache.get( key );

	if ( ! roster ) {

		const rng = new Random( team.seed );
		const used = new Set();
		roster = POSITIONS.map( pos => {

			let n;
			do n = rng.int( 0, 55 ); while ( used.has( n ) );
			used.add( n );
			return generatePlayer( rng, pos, clamp( team.level + bump + rng.range( - 0.07, 0.07 ), 0.05, 1 ), n );

		} );
		rosterCache.set( key, roster );

	}

	const slots = { 1: [ 1 ], 2: [ 0, 3 ], 3: [ 0, 2, 4 ], 4: [ 0, 1, 2, 4 ], 5: [ 0, 1, 2, 3, 4 ] }[ size ];
	return slots.map( i => roster[ i ] );

}

export function teamRating( roster ) {

	return Math.round( roster.reduce( ( s, p ) => s + overall( p.attrs, p.position ), 0 ) / roster.length );

}

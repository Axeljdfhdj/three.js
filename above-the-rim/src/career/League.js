import { Random } from '../core/math.js';

/** Circle method round robin. Returns rounds of [ home, away ] ids. */
export function roundRobin( ids ) {

	const list = ids.slice(), rounds = [];
	if ( list.length % 2 ) list.push( null );
	const n = list.length;

	for ( let r = 0; r < n - 1; r ++ ) {

		const round = [];
		for ( let i = 0; i < n / 2; i ++ ) {

			const a = list[ i ], b = list[ n - 1 - i ];
			if ( a && b ) round.push( ( r + i ) % 2 ? [ b, a ] : [ a, b ] );

		}

		rounds.push( round );
		list.splice( 1, 0, list.pop() );

	}

	return rounds;

}

/** Final score for a game nobody plays, from team strength and luck. Never a tie. */
export function simulateScore( rng, levelA, levelB, minutes ) {

	const base = 12.2 * minutes, edge = ( levelA - levelB ) * 34 * minutes / 3 * 1.4;
	const luck = () => rng.gauss() * 1.9 * Math.sqrt( minutes );
	let a = Math.max( 4, Math.round( base + edge / 2 + luck() ) );
	const b = Math.max( 4, Math.round( base - edge / 2 + luck() ) );
	if ( a === b ) a += rng.chance( 0.5 + ( levelA - levelB ) * 1.5 ) ? 2 : - 1;
	return [ a, b ];

}

export function emptyStandings( ids ) {

	const table = {};
	for ( const id of ids ) table[ id ] = { w: 0, l: 0, pf: 0, pa: 0 };
	return table;

}

export function addResult( table, a, b, sa, sb ) {

	const A = table[ a ], B = table[ b ];
	A.pf += sa;
	A.pa += sb;
	B.pf += sb;
	B.pa += sa;
	( sa > sb ? A : B ).w ++;
	( sa > sb ? B : A ).l ++;

}

/** Ids ordered by wins, then point difference. */
export function ranking( table ) {

	return Object.keys( table ).sort( ( x, y ) => {

		const a = table[ x ], b = table[ y ];
		return b.w - a.w || a.l - b.l || ( b.pf - b.pa ) - ( a.pf - a.pa ) || ( x < y ? - 1 : 1 );

	} );

}

/** Stable random stream for one moment of a career. */
export function streamFor( career, salt ) {

	let h = career.seed >>> 0;
	for ( const c of String( salt ) ) h = Math.imul( h ^ c.charCodeAt( 0 ), 2654435761 ) >>> 0;
	return new Random( ( h % 2147483646 ) + 1 );

}

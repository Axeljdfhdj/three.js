/**
 * Seeded pseudo random generator (mulberry32). Deterministic across browsers / Node, so a
 * seed reproduces the same world for every player (procedural generation, multiplayer).
 */
export class SeededRandom {

	private state: number;
	readonly seed: number;

	constructor( seed: number | string = Date.now() ) {

		this.seed = typeof seed === 'string' ? hashString( seed ) : seed >>> 0;
		this.state = this.seed;

	}

	/** Float in [0, 1). Compatible with APIs expecting a `{ random(): number }` object. */
	random(): number {

		let t = ( this.state = ( this.state + 0x6d2b79f5 ) >>> 0 );
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	}

	range( min: number, max: number ): number {

		return min + this.random() * ( max - min );

	}

	/** Integer in [min, max] inclusive. */
	int( min: number, max: number ): number {

		return Math.floor( this.range( min, max + 1 ) );

	}

	chance( p: number ): boolean {

		return this.random() < p;

	}

	pick<T>( items: readonly T[] ): T {

		return items[ Math.floor( this.random() * items.length ) ];

	}

	/** Weighted pick: `weighted([['common', 10], ['rare', 1]])`. */
	weighted<T>( entries: readonly ( readonly [ T, number ] )[] ): T {

		const total = entries.reduce( ( s, e ) => s + e[ 1 ], 0 );
		let r = this.random() * total;
		for ( const [ item, w ] of entries ) {

			r -= w;
			if ( r <= 0 ) return item;

		}

		return entries[ entries.length - 1 ][ 0 ];

	}

	shuffle<T>( items: T[] ): T[] {

		for ( let i = items.length - 1; i > 0; i -- ) {

			const j = Math.floor( this.random() * ( i + 1 ) );
			[ items[ i ], items[ j ] ] = [ items[ j ], items[ i ] ];

		}

		return items;

	}

	/** Derive an independent generator (e.g. one per chunk) from this seed plus keys. */
	fork( ...keys: ( number | string )[] ): SeededRandom {

		return new SeededRandom( hashString( `${this.seed}:${keys.join( ':' )}` ) );

	}

}

/** FNV-1a 32-bit string hash. */
export function hashString( s: string ): number {

	let h = 0x811c9dc5;
	for ( let i = 0; i < s.length; i ++ ) {

		h ^= s.charCodeAt( i );
		h = Math.imul( h, 0x01000193 );

	}

	return h >>> 0;

}

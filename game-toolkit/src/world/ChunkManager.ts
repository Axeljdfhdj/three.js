export interface ChunkManagerOptions<T> {
	/** Chunk edge length in world units. */
	chunkSize: number;
	/** Radius (in chunks) kept loaded around the viewer. */
	viewDistance: number;
	/** Create a chunk (may be async, e.g. worker generation). */
	load: ( cx: number, cz: number ) => T | Promise<T>;
	unload: ( chunk: T, cx: number, cz: number ) => void;
	/** Max chunks started per update to avoid hitches. Default 2. */
	maxLoadsPerUpdate?: number;
}

/**
 * Streams square chunks around a moving point (infinite terrain, large open worlds).
 * Loads nearest-first, unloads with one chunk of hysteresis so borders do not thrash.
 */
export class ChunkManager<T> {

	readonly chunks = new Map<string, T>();
	private pending = new Set<string>();
	private options: ChunkManagerOptions<T>;

	constructor( options: ChunkManagerOptions<T> ) {

		this.options = options;

	}

	static key( cx: number, cz: number ): string {

		return `${cx},${cz}`;

	}

	update( x: number, z: number ): void {

		const { chunkSize, viewDistance } = this.options;
		const pcx = Math.floor( x / chunkSize ), pcz = Math.floor( z / chunkSize );

		for ( const [ key, chunk ] of this.chunks ) {

			const [ cx, cz ] = key.split( ',' ).map( Number );
			if ( Math.max( Math.abs( cx - pcx ), Math.abs( cz - pcz ) ) > viewDistance + 1 ) {

				this.options.unload( chunk, cx, cz );
				this.chunks.delete( key );

			}

		}

		const wanted: [ number, number, number ][] = [];
		for ( let dz = - viewDistance; dz <= viewDistance; dz ++ ) for ( let dx = - viewDistance; dx <= viewDistance; dx ++ ) {

			const key = ChunkManager.key( pcx + dx, pcz + dz );
			if ( ! this.chunks.has( key ) && ! this.pending.has( key ) ) wanted.push( [ pcx + dx, pcz + dz, dx * dx + dz * dz ] );

		}

		wanted.sort( ( a, b ) => a[ 2 ] - b[ 2 ] );
		for ( const [ cx, cz ] of wanted.slice( 0, this.options.maxLoadsPerUpdate ?? 2 ) ) {

			const key = ChunkManager.key( cx, cz );
			this.pending.add( key );
			Promise.resolve( this.options.load( cx, cz ) ).then( ( chunk ) => {

				this.pending.delete( key );
				// Viewer may have moved away while loading.
				const cur = this.lastCenter;
				if ( cur && Math.max( Math.abs( cx - cur[ 0 ] ), Math.abs( cz - cur[ 1 ] ) ) > viewDistance + 1 ) this.options.unload( chunk, cx, cz );
				else this.chunks.set( key, chunk );

			} );

		}

		this.lastCenter = [ pcx, pcz ];

	}

	private lastCenter: [ number, number ] | null = null;

	clear(): void {

		for ( const [ key, chunk ] of this.chunks ) {

			const [ cx, cz ] = key.split( ',' ).map( Number );
			this.options.unload( chunk, cx, cz );

		}

		this.chunks.clear();

	}

}

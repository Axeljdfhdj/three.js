/** Async key/value storage used by SaveManager. Implement it for cloud saves, Steam, etc. */
export interface StorageBackend {
	get( key: string ): Promise<string | null>;
	set( key: string, value: string ): Promise<void>;
	delete( key: string ): Promise<void>;
	keys( prefix: string ): Promise<string[]>;
}

/** In-memory storage (tests, servers, private browsing fallback). */
export class MemoryBackend implements StorageBackend {

	readonly data = new Map<string, string>();
	async get( key: string ) {

		return this.data.get( key ) ?? null;

	}

	async set( key: string, value: string ) {

		this.data.set( key, value );

	}

	async delete( key: string ) {

		this.data.delete( key );

	}

	async keys( prefix: string ) {

		return [ ...this.data.keys() ].filter( ( k ) => k.startsWith( prefix ) );

	}

}

/** localStorage (~5 MB, synchronous under the hood). Good default for small saves. */
export class LocalStorageBackend implements StorageBackend {

	async get( key: string ) {

		return localStorage.getItem( key );

	}

	async set( key: string, value: string ) {

		localStorage.setItem( key, value );

	}

	async delete( key: string ) {

		localStorage.removeItem( key );

	}

	async keys( prefix: string ) {

		const out: string[] = [];
		for ( let i = 0; i < localStorage.length; i ++ ) {

			const k = localStorage.key( i );
			if ( k?.startsWith( prefix ) ) out.push( k );

		}

		return out;

	}

}

/** IndexedDB storage (hundreds of MB; use for large worlds / many slots). */
export class IndexedDBBackend implements StorageBackend {

	private db: Promise<IDBDatabase>;

	constructor( dbName = 'gtk-saves', private store = 'saves' ) {

		this.db = new Promise( ( resolve, reject ) => {

			const req = indexedDB.open( dbName, 1 );
			req.onupgradeneeded = () => req.result.createObjectStore( store );
			req.onsuccess = () => resolve( req.result );
			req.onerror = () => reject( req.error );

		} );

	}

	private async tx<T>( mode: IDBTransactionMode, fn: ( s: IDBObjectStore ) => IDBRequest<T> ): Promise<T> {

		const db = await this.db;
		return new Promise( ( resolve, reject ) => {

			const req = fn( db.transaction( this.store, mode ).objectStore( this.store ) );
			req.onsuccess = () => resolve( req.result );
			req.onerror = () => reject( req.error );

		} );

	}

	async get( key: string ) {

		return ( await this.tx<string | undefined>( 'readonly', ( s ) => s.get( key ) ) ) ?? null;

	}

	async set( key: string, value: string ) {

		await this.tx( 'readwrite', ( s ) => s.put( value, key ) );

	}

	async delete( key: string ) {

		await this.tx( 'readwrite', ( s ) => s.delete( key ) );

	}

	async keys( prefix: string ) {

		const all = await this.tx<IDBValidKey[]>( 'readonly', ( s ) => s.getAllKeys() );
		return all.map( String ).filter( ( k ) => k.startsWith( prefix ) );

	}

}

/** Picks IndexedDB, then localStorage, then memory, depending on availability. */
export function createDefaultBackend(): StorageBackend {

	try {

		if ( typeof indexedDB !== 'undefined' ) return new IndexedDBBackend();

	} catch { /* blocked */ }

	try {

		if ( typeof localStorage !== 'undefined' ) {

			localStorage.setItem( '__gtk_probe', '1' );
			localStorage.removeItem( '__gtk_probe' );
			return new LocalStorageBackend();

		}

	} catch { /* blocked */ }

	return new MemoryBackend();

}

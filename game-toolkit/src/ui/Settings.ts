import { EventBus } from '../core/EventBus.ts';

/**
 * Typed, persistent game settings (volume, sensitivity, quality...). Values are saved to
 * localStorage under `storageKey` on every change.
 *
 * ```ts
 * const settings = new Settings( 'mygame.settings', { masterVolume: 0.8, invertY: false } );
 * settings.events.on( 'change', ( { key, value } ) => ... );
 * ```
 */
export class Settings<T extends Record<string, number | boolean | string>> {

	readonly events = new EventBus<{ change: { key: keyof T; value: T[ keyof T ] } }>();
	readonly defaults: T;
	private values: T;
	private storageKey: string | null;

	constructor( storageKey: string | null, defaults: T ) {

		this.storageKey = storageKey;
		this.defaults = { ...defaults };
		this.values = { ...defaults };
		if ( storageKey && typeof localStorage !== 'undefined' ) {

			try {

				const raw = localStorage.getItem( storageKey );
				if ( raw ) {

					const parsed = JSON.parse( raw ) as Partial<T>;
					for ( const k of Object.keys( defaults ) as ( keyof T )[] ) {

						if ( parsed[ k ] !== undefined && typeof parsed[ k ] === typeof defaults[ k ] ) this.values[ k ] = parsed[ k ] as T[ keyof T ];

					}

				}

			} catch { /* corrupted settings: keep defaults */ }

		}

	}

	get<K extends keyof T>( key: K ): T[ K ] {

		return this.values[ key ];

	}

	set<K extends keyof T>( key: K, value: T[ K ] ): void {

		if ( this.values[ key ] === value ) return;
		this.values[ key ] = value;
		this.persist();
		this.events.emit( 'change', { key, value } );

	}

	all(): Readonly<T> {

		return this.values;

	}

	reset(): void {

		for ( const k of Object.keys( this.defaults ) as ( keyof T )[] ) this.set( k, this.defaults[ k ] );

	}

	/** Call `fn` now and on every change of `key`. */
	bind<K extends keyof T>( key: K, fn: ( value: T[ K ] ) => void ): () => void {

		fn( this.values[ key ] );
		return this.events.on( 'change', ( e ) => {

			if ( e.key === key ) fn( e.value as T[ K ] );

		} );

	}

	private persist(): void {

		if ( ! this.storageKey || typeof localStorage === 'undefined' ) return;
		try {

			localStorage.setItem( this.storageKey, JSON.stringify( this.values ) );

		} catch { /* quota / private mode */ }

	}

}

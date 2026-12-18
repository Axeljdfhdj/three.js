export type Listener<T> = ( payload: T ) => void;

/**
 * Minimal strongly typed event emitter.
 *
 * ```ts
 * const bus = new EventBus<{ score: number; died: void }>();
 * const off = bus.on( 'score', ( s ) => console.log( s ) );
 * bus.emit( 'score', 10 );
 * off();
 * ```
 */
export class EventBus<Events extends object> {

	private listeners = new Map<keyof Events, Set<Listener<any>>>();

	on<K extends keyof Events>( type: K, listener: Listener<Events[ K ]> ): () => void {

		let set = this.listeners.get( type );
		if ( ! set ) {

			set = new Set();
			this.listeners.set( type, set );

		}

		set.add( listener );
		return () => this.off( type, listener );

	}

	once<K extends keyof Events>( type: K, listener: Listener<Events[ K ]> ): () => void {

		const off = this.on( type, ( payload ) => {

			off();
			listener( payload );

		} );
		return off;

	}

	off<K extends keyof Events>( type: K, listener: Listener<Events[ K ]> ): void {

		this.listeners.get( type )?.delete( listener );

	}

	emit<K extends keyof Events>( type: K, ...args: Events[ K ] extends void ? [] : [ Events[ K ] ] ): void {

		const set = this.listeners.get( type );
		if ( ! set ) return;
		for ( const listener of [ ...set ] ) listener( args[ 0 ] as Events[ K ] );

	}

	clear(): void {

		this.listeners.clear();

	}

}

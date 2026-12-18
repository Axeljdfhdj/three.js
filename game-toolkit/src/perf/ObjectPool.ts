/**
 * Generic object pool: reuse bullets, particles, enemies, decals instead of allocating
 * (avoids GC spikes). `acquire` returns a recycled or new instance; `release` returns it.
 */
export class ObjectPool<T> {

	private free: T[] = [];
	private active = new Set<T>();
	readonly max: number;

	constructor( private factory: () => T, private reset?: ( item: T ) => void, options: { prewarm?: number; max?: number } = {} ) {

		this.max = options.max ?? Infinity;
		for ( let i = 0; i < ( options.prewarm ?? 0 ); i ++ ) this.free.push( factory() );

	}

	/** Returns null when `max` active objects already exist. */
	acquire(): T | null {

		if ( this.active.size >= this.max ) return null;
		const item = this.free.pop() ?? this.factory();
		this.active.add( item );
		return item;

	}

	release( item: T ): void {

		if ( ! this.active.delete( item ) ) return;
		this.reset?.( item );
		this.free.push( item );

	}

	releaseAll(): void {

		for ( const item of [ ...this.active ] ) this.release( item );

	}

	forEachActive( fn: ( item: T ) => void ): void {

		for ( const item of this.active ) fn( item );

	}

	get activeCount(): number {

		return this.active.size;

	}

	get freeCount(): number {

		return this.free.length;

	}

}

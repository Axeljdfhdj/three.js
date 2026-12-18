export type RAPIER = typeof import( '@dimforge/rapier3d-compat' );

let rapierPromise: Promise<RAPIER> | null = null;

/**
 * Lazily loads and initialises Rapier (the -compat build with inlined wasm).
 * Safe to call many times; the module is only fetched / instantiated once.
 */
export function loadRapier(): Promise<RAPIER> {

	if ( ! rapierPromise ) {

		rapierPromise = import( '@dimforge/rapier3d-compat' ).then( async ( mod ) => {

			const R = ( ( mod as unknown as { default?: RAPIER } ).default ?? mod ) as RAPIER;
			await R.init();
			return R;

		} );

	}

	return rapierPromise;

}

/**
 * Packs Rapier collision groups. `memberships` / `filter` are lists of group indices 0..15.
 * Two colliders interact if each one's membership intersects the other's filter.
 */
export function collisionGroups( memberships: number[], filter: number[] ): number {

	let m = 0;
	let f = 0;
	for ( const g of memberships ) m |= 1 << g;
	for ( const g of filter ) f |= 1 << g;
	return ( ( m & 0xffff ) << 16 ) | ( f & 0xffff );

}

/** Conventional group indices. Games may define their own. */
export const Groups = {
	Default: 0,
	Player: 1,
	NPC: 2,
	Static: 3,
	Dynamic: 4,
	Trigger: 5,
	Projectile: 6
} as const;

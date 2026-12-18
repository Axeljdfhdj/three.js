import { EventBus } from '../core/EventBus.ts';

export interface ItemDefinition {
	id: string;
	name: string;
	description?: string;
	/** Emoji, URL or sprite key for UI. */
	icon?: string;
	/** Max units per slot. Default 1 (unstackable). */
	maxStack?: number;
	/** Weight per unit (for weight-limited inventories). Default 0. */
	weight?: number;
	category?: string;
	/** Equipment slot this item fits ("head", "weapon", ...). */
	equipSlot?: string;
	rarity?: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
	value?: number;
	/** Arbitrary game data (damage, heal amount...). */
	data?: Record<string, unknown>;
}

/** Global item catalogue shared by inventories, loot tables and save data. */
export class ItemRegistry {

	private items = new Map<string, ItemDefinition>();

	register( ...defs: ItemDefinition[] ): this {

		for ( const d of defs ) this.items.set( d.id, d );
		return this;

	}

	get( id: string ): ItemDefinition {

		const d = this.items.get( id );
		if ( ! d ) throw new Error( `Unknown item "${id}"` );
		return d;

	}

	has( id: string ): boolean {

		return this.items.has( id );

	}

	all(): ItemDefinition[] {

		return [ ...this.items.values() ];

	}

}

export interface ItemStack {
	id: string;
	count: number;
	/** Per-instance data (durability, enchantments...). Stacks only merge if both lack it. */
	meta?: Record<string, unknown>;
}

export interface InventoryEvents {
	changed: void;
	added: { id: string; count: number };
	removed: { id: string; count: number };
	full: { id: string; leftover: number };
}

export interface InventoryOptions {
	slots?: number;
	/** Max total weight (Infinity = unlimited). */
	maxWeight?: number;
}

export type SerializedInventory = { slots: ( ItemStack | null )[] };

/**
 * Slot-based inventory with stacking, weight limit, move / split / swap, sorting and
 * serialization. UI-agnostic: listen to `events.changed` and re-render.
 */
export class Inventory {

	readonly events = new EventBus<InventoryEvents>();
	readonly registry: ItemRegistry;
	readonly slots: ( ItemStack | null )[];
	maxWeight: number;

	constructor( registry: ItemRegistry, options: InventoryOptions = {} ) {

		this.registry = registry;
		this.slots = new Array( options.slots ?? 24 ).fill( null );
		this.maxWeight = options.maxWeight ?? Infinity;

	}

	get size(): number {

		return this.slots.length;

	}

	get totalWeight(): number {

		return this.slots.reduce( ( w, s ) => w + ( s ? ( this.registry.get( s.id ).weight ?? 0 ) * s.count : 0 ), 0 );

	}

	count( id: string ): number {

		return this.slots.reduce( ( n, s ) => n + ( s?.id === id ? s.count : 0 ), 0 );

	}

	has( id: string, count = 1 ): boolean {

		return this.count( id ) >= count;

	}

	/**
	 * Add items, filling existing stacks first, then empty slots. Respects the weight limit.
	 * Returns the number that did NOT fit (0 = all added).
	 */
	add( id: string, count = 1, meta?: Record<string, unknown> ): number {

		const leftover = this.insert( id, count, meta );
		const added = count - leftover;
		if ( added > 0 ) {

			this.events.emit( 'added', { id, count: added } );
			this.events.emit( 'changed' );

		}

		if ( leftover > 0 ) this.events.emit( 'full', { id, leftover } );
		return leftover;

	}

	/** Insert without emitting events; returns leftover. */
	private insert( id: string, count: number, meta?: Record<string, unknown> ): number {

		const def = this.registry.get( id );
		const maxStack = meta ? 1 : def.maxStack ?? 1;
		const unitWeight = def.weight ?? 0;
		let remaining = count;
		if ( unitWeight > 0 && this.maxWeight < Infinity ) {

			const canCarry = Math.floor( ( this.maxWeight - this.totalWeight ) / unitWeight + 1e-9 );
			remaining = Math.min( remaining, Math.max( 0, canCarry ) );

		}

		const overweight = count - remaining;

		if ( ! meta ) {

			for ( const s of this.slots ) {

				if ( remaining <= 0 ) break;
				if ( s && s.id === id && ! s.meta && s.count < maxStack ) {

					const n = Math.min( maxStack - s.count, remaining );
					s.count += n;
					remaining -= n;

				}

			}

		}

		for ( let i = 0; i < this.slots.length && remaining > 0; i ++ ) {

			if ( this.slots[ i ] ) continue;
			const n = Math.min( maxStack, remaining );
			this.slots[ i ] = { id, count: n, ...( meta ? { meta: structuredClone( meta ) } : {} ) };
			remaining -= n;

		}

		return remaining + overweight;

	}

	/** Remove up to `count` units of an item (from the last slots first). Returns how many were removed. */
	remove( id: string, count = 1 ): number {

		let remaining = count;
		for ( let i = this.slots.length - 1; i >= 0 && remaining > 0; i -- ) {

			const s = this.slots[ i ];
			if ( ! s || s.id !== id ) continue;
			const n = Math.min( s.count, remaining );
			s.count -= n;
			remaining -= n;
			if ( s.count === 0 ) this.slots[ i ] = null;

		}

		const removed = count - remaining;
		if ( removed > 0 ) {

			this.events.emit( 'removed', { id, count: removed } );
			this.events.emit( 'changed' );

		}

		return removed;

	}

	/** Remove a quantity from a specific slot and return it as a stack. */
	takeFromSlot( index: number, count = Infinity ): ItemStack | null {

		const s = this.slots[ index ];
		if ( ! s ) return null;
		const n = Math.min( count, s.count );
		s.count -= n;
		if ( s.count === 0 ) this.slots[ index ] = null;
		this.events.emit( 'removed', { id: s.id, count: n } );
		this.events.emit( 'changed' );
		return { id: s.id, count: n, ...( s.meta ? { meta: s.meta } : {} ) };

	}

	/** Drag & drop semantics: merge into same item stacks, otherwise swap. */
	move( from: number, to: number ): void {

		if ( from === to ) return;
		const a = this.slots[ from ], b = this.slots[ to ];
		if ( ! a ) return;
		if ( b && b.id === a.id && ! a.meta && ! b.meta ) {

			const max = this.registry.get( a.id ).maxStack ?? 1;
			const n = Math.min( max - b.count, a.count );
			b.count += n;
			a.count -= n;
			if ( a.count === 0 ) this.slots[ from ] = null;

		} else {

			this.slots[ from ] = b;
			this.slots[ to ] = a;

		}

		this.events.emit( 'changed' );

	}

	/** Split half (or `count`) of a stack into the first empty slot. Returns the new slot index or -1. */
	split( index: number, count?: number ): number {

		const s = this.slots[ index ];
		if ( ! s || s.count < 2 ) return - 1;
		const empty = this.slots.indexOf( null );
		if ( empty < 0 ) return - 1;
		const n = Math.min( s.count - 1, count ?? Math.floor( s.count / 2 ) );
		s.count -= n;
		this.slots[ empty ] = { id: s.id, count: n };
		this.events.emit( 'changed' );
		return empty;

	}

	/** Merge partial stacks and sort by category, then name. */
	sort(): void {

		const items = this.slots.filter( ( s ): s is ItemStack => !! s );
		this.slots.fill( null );
		items.sort( ( a, b ) => {

			const da = this.registry.get( a.id ), db = this.registry.get( b.id );
			return ( da.category ?? '' ).localeCompare( db.category ?? '' ) || da.name.localeCompare( db.name );

		} );
		for ( const s of items ) this.insert( s.id, s.count, s.meta );
		this.events.emit( 'changed' );

	}

	clear(): void {

		this.slots.fill( null );
		this.events.emit( 'changed' );

	}

	serialize(): SerializedInventory {

		return { slots: this.slots.map( ( s ) => ( s ? structuredClone( s ) : null ) ) };

	}

	deserialize( data: SerializedInventory ): void {

		this.slots.fill( null );
		data.slots.slice( 0, this.slots.length ).forEach( ( s, i ) => {

			if ( s && this.registry.has( s.id ) ) this.slots[ i ] = structuredClone( s );

		} );
		this.events.emit( 'changed' );

	}

}

/** Named equipment slots that accept items whose `equipSlot` matches. */
export class Equipment {

	readonly events = new EventBus<{ changed: { slot: string; item: ItemStack | null } }>();
	readonly slots = new Map<string, ItemStack | null>();
	private registry: ItemRegistry;

	constructor( registry: ItemRegistry, slotNames: string[] = [ 'head', 'body', 'weapon', 'offhand', 'accessory' ] ) {

		this.registry = registry;
		for ( const s of slotNames ) this.slots.set( s, null );

	}

	/** Equip from an inventory slot; the previously equipped item goes back to the inventory. */
	equipFrom( inventory: Inventory, index: number ): boolean {

		const stack = inventory.slots[ index ];
		if ( ! stack ) return false;
		const slot = this.registry.get( stack.id ).equipSlot;
		if ( ! slot || ! this.slots.has( slot ) ) return false;
		const item = inventory.takeFromSlot( index, 1 )!;
		const previous = this.slots.get( slot );
		this.slots.set( slot, item );
		if ( previous ) inventory.add( previous.id, previous.count, previous.meta );
		this.events.emit( 'changed', { slot, item } );
		return true;

	}

	unequipTo( inventory: Inventory, slot: string ): boolean {

		const item = this.slots.get( slot );
		if ( ! item ) return false;
		if ( inventory.add( item.id, item.count, item.meta ) > 0 ) return false;
		this.slots.set( slot, null );
		this.events.emit( 'changed', { slot, item: null } );
		return true;

	}

	get( slot: string ): ItemStack | null {

		return this.slots.get( slot ) ?? null;

	}

	serialize(): Record<string, ItemStack | null> {

		return Object.fromEntries( this.slots );

	}

	deserialize( data: Record<string, ItemStack | null> ): void {

		for ( const [ k, v ] of Object.entries( data ) ) if ( this.slots.has( k ) ) this.slots.set( k, v );

	}

}

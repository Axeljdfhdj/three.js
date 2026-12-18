import { describe, expect, it, vi } from 'vitest';
import { Equipment, Health, Inventory, ItemRegistry } from '@gtk/gameplay';

const registry = new ItemRegistry().register(
	{ id: 'crystal', name: 'Crystal', maxStack: 10, weight: 0.5 },
	{ id: 'sword', name: 'Sword', equipSlot: 'weapon', weight: 3 },
	{ id: 'potion', name: 'Potion', maxStack: 5, weight: 0.2 }
);

describe( 'Inventory', () => {

	it( 'stacks, overflows into new slots and reports leftovers', () => {

		const inv = new Inventory( registry, { slots: 3 } );
		const added = vi.fn(), full = vi.fn();
		inv.events.on( 'added', added );
		inv.events.on( 'full', full );
		expect( inv.add( 'crystal', 25 ) ).toBe( 0 ); // 10 + 10 + 5
		expect( inv.count( 'crystal' ) ).toBe( 25 );
		expect( inv.add( 'crystal', 10 ) ).toBe( 5 ); // only 5 fit in the last stack
		expect( full ).toHaveBeenCalled();
		expect( inv.add( 'sword' ) ).toBe( 1 );
		expect( added ).toHaveBeenCalled();
		expect( inv.remove( 'crystal', 12 ) ).toBe( 12 );
		expect( inv.count( 'crystal' ) ).toBe( 18 );

	} );

	it( 'enforces max weight', () => {

		const inv = new Inventory( registry, { slots: 10, maxWeight: 7 } );
		expect( inv.add( 'sword', 3 ) ).toBe( 1 );
		expect( inv.totalWeight ).toBeCloseTo( 6 );
		expect( inv.add( 'crystal', 5 ) ).toBe( 3 ); // 2 * 0.5 = 1 kg fits

	} );

	it( 'move merges / swaps, split, sort, and serialize roundtrip', () => {

		const inv = new Inventory( registry, { slots: 6 } );
		inv.add( 'potion', 3 );
		inv.add( 'sword' );
		inv.split( 0, 1 );
		expect( inv.count( 'potion' ) ).toBe( 3 );
		const potionSlots = inv.slots.filter( ( s ) => s?.id === 'potion' );
		expect( potionSlots.length ).toBe( 2 );
		const a = inv.slots.findIndex( ( s ) => s?.id === 'potion' );
		const b = inv.slots.findIndex( ( s, i ) => i !== a && s?.id === 'potion' );
		inv.move( b, a ); // merge back
		expect( inv.slots.filter( ( s ) => s?.id === 'potion' ).length ).toBe( 1 );
		inv.move( 0, 5 );
		inv.sort();
		expect( inv.slots[ 0 ] ).not.toBeNull();
		const data = JSON.parse( JSON.stringify( inv.serialize() ) );
		const copy = new Inventory( registry, { slots: 6 } );
		copy.deserialize( data );
		expect( copy.count( 'potion' ) ).toBe( 3 );
		expect( copy.count( 'sword' ) ).toBe( 1 );

	} );

	it( 'Equipment only accepts matching slots', () => {

		const inv = new Inventory( registry, { slots: 4 } );
		inv.add( 'sword' ); inv.add( 'potion' );
		const eq = new Equipment( registry, [ 'weapon', 'head' ] );
		const potionIdx = inv.slots.findIndex( ( s ) => s?.id === 'potion' );
		expect( eq.equipFrom( inv, potionIdx ) ).toBe( false );
		const swordIdx = inv.slots.findIndex( ( s ) => s?.id === 'sword' );
		expect( eq.equipFrom( inv, swordIdx ) ).toBe( true );
		expect( eq.get( 'weapon' )?.id ).toBe( 'sword' );
		expect( inv.count( 'sword' ) ).toBe( 0 );
		expect( eq.unequipTo( inv, 'weapon' ) ).toBe( true );
		expect( inv.count( 'sword' ) ).toBe( 1 );

	} );

} );

describe( 'Health', () => {

	it( 'damage, invulnerability window, death, regen and revive', () => {

		const hp = new Health( 100, { invulnerability: 0.5, regenRate: 10, regenDelay: 1 } );
		const died = vi.fn();
		hp.events.on( 'died', died );
		expect( hp.damage( 30 ) ).toBe( true );
		expect( hp.damage( 30 ) ).toBe( false ); // invulnerable
		hp.update( 0.6 );
		hp.damage( 30 );
		expect( hp.current ).toBe( 40 );
		hp.update( 1.0 ); // regen delay elapsed
		hp.update( 1.0 );
		expect( hp.current ).toBeGreaterThan( 40 );
		hp.update( 0.6 );
		hp.damage( 1000 );
		expect( hp.dead ).toBe( true );
		expect( died ).toHaveBeenCalledTimes( 1 );
		hp.update( 10 );
		expect( hp.current ).toBe( 0 ); // no regen when dead
		hp.revive( 0.5 );
		expect( hp.current ).toBe( 50 );

	} );

} );

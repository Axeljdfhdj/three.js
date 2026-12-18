/**
 * Multiplayer integration: starts the reference Colyseus server in-process and connects
 * two real @colyseus/sdk clients through the toolkit's NetworkClient.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Object3D } from 'three';
import { startServer } from '../../server/index.ts';
import { NetworkClient, RemoteEntities, Msg } from '@gtk/net';

const PORT = 2599;
const wait = ( ms: number ) => new Promise( ( r ) => setTimeout( r, ms ) );
async function until( fn: () => boolean, timeout = 3000 ) {

	const t0 = Date.now();
	while ( ! fn() ) {

		if ( Date.now() - t0 > timeout ) throw new Error( 'timeout' );
		await wait( 20 );

	}

}

describe( 'Colyseus room + NetworkClient', () => {

	let server: Awaited<ReturnType<typeof startServer>>;
	let a: NetworkClient, b: NetworkClient;
	const bAdded: string[] = [], bItems: string[] = [];

	beforeAll( async () => {

		server = await startServer( PORT, { items: [ { id: 'gem', kind: 'crystal', x: 2, y: 0, z: 0 } ], respawnSeconds: 0.3 } );
		a = await NetworkClient.connect( { url: `ws://localhost:${PORT}`, options: { name: 'Alice' } } );
		b = await NetworkClient.connect( { url: `ws://localhost:${PORT}`, options: { name: 'Bob', x: 8 } } );
		// subscribing after connect() must still report entities that were already in the room
		b.events.on( 'playerAdded', ( e ) => bAdded.push( e.sessionId ) );
		b.events.on( 'itemAdded', ( e ) => bItems.push( e.id ) );

	} );

	afterAll( async () => {

		await a?.leave();
		await b?.leave();
		await server?.gracefullyShutdown( false );

	} );

	it( 'both clients join the same room and see each other', async () => {

		await until( () => a.state.players.size === 2 && b.state.players.size === 2 );
		expect( bAdded.sort() ).toEqual( [ a.sessionId, b.sessionId ].sort() ); // includes the player already present
		expect( bItems ).toEqual( [ 'gem' ] );
		const names = [ ...b.state.players.values() ].map( ( p ) => p.name ).sort();
		expect( names ).toEqual( [ 'Alice', 'Bob' ] );
		expect( b.state.items.has( 'gem' ) ).toBe( true );

	} );

	it( 'state messages sync, are throttled/deduped and speed-clamped by the server', async () => {

		expect( a.sendState( { x: 0.4, y: 0, z: 0, ry: 1, anim: 'walk' }, 1000 ) ).toBe( true );
		expect( a.sendState( { x: 0.5, y: 0, z: 0, ry: 1, anim: 'walk' }, 1010 ) ).toBe( false ); // < 50 ms later
		await until( () => Math.abs( ( b.state.players.get( a.sessionId )?.x ?? 0 ) - 0.4 ) < 1e-4 ); // float32 field
		expect( b.state.players.get( a.sessionId )!.anim ).toBe( 'walk' );
		await wait( 60 );
		a.sendState( { x: 500, y: 0, z: 0, ry: 1, anim: 'run' }, 2000 ); // teleport hack
		await until( () => b.state.players.get( a.sessionId )!.anim === 'run' );
		expect( b.state.players.get( a.sessionId )!.x ).toBeLessThan( 10 );

	} );

	it( 'pickups are validated by range, broadcast and respawned', async () => {

		// move Alice back next to the gem (in small, legal steps)
		for ( let i = 0; i < 20 && Math.abs( a.state.players.get( a.sessionId )!.x - 2 ) > 1; i ++ ) {

			await wait( 60 );
			a.sendState( { x: 2, y: 0, z: 0, ry: 0, anim: 'walk' }, 3000 + i * 100 );
			await wait( 60 );

		}

		const picked: unknown[] = [];
		b.events.on( 'message', ( m ) => {

			if ( m.type === Msg.PickedUp ) picked.push( m.payload );

		} );
		b.send( Msg.Pickup, { itemId: 'gem' } ); // Bob is 6 m away: rejected
		await wait( 150 );
		expect( b.state.items.has( 'gem' ) ).toBe( true );
		a.send( Msg.Pickup, { itemId: 'gem' } );
		await until( () => ! b.state.items.has( 'gem' ) );
		await until( () => picked.length === 1 );
		expect( picked[ 0 ] ).toMatchObject( { itemId: 'gem', by: a.sessionId, kind: 'crystal' } );
		await until( () => b.state.items.has( 'gem' ), 2000 ); // respawned

	} );

	it( 'chat relays, ping measures rtt, leave removes the player', async () => {

		const chats: unknown[] = [];
		a.events.on( 'message', ( m ) => m.type === Msg.Chat && chats.push( m.payload ) );
		b.send( Msg.Chat, { text: 'hello' } );
		await until( () => chats.length === 1 );
		expect( chats[ 0 ] ).toMatchObject( { text: 'hello' } );
		await until( () => a.rtt > 0, 5000 );
		await b.leave();
		await until( () => a.state.players.size === 1 );

	} );

	it( 'RemoteEntities interpolates between snapshots with a delay', () => {

		const anims: string[] = [];
		const remote = new RemoteEntities( { create: () => new Object3D(), onAnimation: ( _e, a ) => anims.push( a ), delay: 0.1 } );
		const p = ( x: number, anim: string ) => ( { name: 'r', color: 0, x, y: 0, z: 0, ry: 0, anim } );
		remote.upsert( 'r', p( 0, 'idle' ), 1.0 );
		remote.upsert( 'r', p( 1, 'walk' ), 1.05 );
		remote.upsert( 'r', p( 2, 'walk' ), 1.1 );
		remote.update( 1.175 ); // renders t = 1.075
		const e = remote.entities.get( 'r' )!;
		expect( e.object.position.x ).toBeCloseTo( 1.5, 5 );
		expect( anims ).toContain( 'walk' );
		remote.remove( 'r' );
		expect( remote.entities.size ).toBe( 0 );

	} );

} );

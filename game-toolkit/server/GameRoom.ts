import { Room, type Client } from '@colyseus/core';
import { GameState, Player, Item } from './GameState.ts';
import { Msg, type StateMessage, type ChatMessage } from '../src/net/protocol.ts';

export interface GameRoomOptions {
	seed?: number;
	/** Spawn these items when the room is created. */
	items?: { id: string; kind: string; x: number; y: number; z: number }[];
	/** Seconds before a picked-up item respawns (0 = never). */
	respawnSeconds?: number;
}

/** Max horizontal speed (m/s) accepted from clients; faster updates are clamped (anti-teleport). */
const MAX_SPEED = 14;
const PICKUP_RANGE = 3.5;
const COLORS = [ 0xff6b6b, 0x6bc5ff, 0x9dff6b, 0xffd56b, 0xd16bff, 0x6bffd8 ];

const finite = ( v: unknown ): v is number => typeof v === 'number' && Number.isFinite( v );

/**
 * Reference authoritative-lite room: clients report their transforms (validated and
 * speed-clamped by the server), the server owns shared world items and pickups, relays
 * chat, and answers pings. Extend or copy it for your game.
 */
export class GameRoom extends Room<{ state: GameState }> {

	maxClients = 16;
	patchRate = 50; // 20 Hz state patches
	state = new GameState();
	private respawnSeconds = 20;
	private initialItems = new Map<string, { kind: string; x: number; y: number; z: number }>();

	messages = {
		[ Msg.State ]: ( client: Client, msg: StateMessage ) => this.onState( client, msg ),
		[ Msg.Pickup ]: ( client: Client, msg: { itemId: string } ) => this.onPickup( client, msg ),
		[ Msg.Chat ]: ( client: Client, msg: ChatMessage ) => {

			const text = String( msg?.text ?? '' ).slice( 0, 200 );
			if ( text ) this.broadcast( Msg.Chat, { from: this.state.players.get( client.sessionId )?.name ?? '?', text } );

		},
		[ Msg.Ping ]: ( client: Client, msg: { t: number } ) => client.send( Msg.Pong, { t: msg?.t ?? 0 } )
	};

	onCreate( options: GameRoomOptions = {} ): void {

		if ( options.seed !== undefined ) this.state.seed = options.seed >>> 0;
		this.respawnSeconds = options.respawnSeconds ?? 20;
		for ( const it of options.items ?? [] ) {

			this.initialItems.set( it.id, it );
			this.spawnItem( it.id );

		}

	}

	private spawnItem( id: string ): void {

		const it = this.initialItems.get( id );
		if ( ! it ) return;
		this.state.items.set( id, new Item( { kind: it.kind, x: it.x, y: it.y, z: it.z } ) );

	}

	onJoin( client: Client, options: { name?: string; x?: number; y?: number; z?: number } = {} ): void {

		const p = new Player();
		p.name = String( options.name ?? `Player ${this.clients.length}` ).slice( 0, 24 );
		p.color = COLORS[ this.clients.length % COLORS.length ];
		p.x = finite( options.x ) ? options.x : 0;
		p.y = finite( options.y ) ? options.y : 0;
		p.z = finite( options.z ) ? options.z : 0;
		p.lastUpdate = Date.now();
		this.state.players.set( client.sessionId, p );

	}

	onLeave( client: Client ): void {

		this.state.players.delete( client.sessionId );

	}

	private onState( client: Client, msg: StateMessage ): void {

		const p = this.state.players.get( client.sessionId );
		if ( ! p || ! msg || ! finite( msg.x ) || ! finite( msg.y ) || ! finite( msg.z ) || ! finite( msg.ry ) ) return;
		const now = Date.now();
		const dt = Math.max( 0.016, ( now - p.lastUpdate ) / 1000 );
		let dx = msg.x - p.x, dz = msg.z - p.z;
		const dist = Math.hypot( dx, dz );
		const maxDist = MAX_SPEED * dt + 0.5;
		if ( dist > maxDist ) {

			dx *= maxDist / dist;
			dz *= maxDist / dist;

		}

		p.x += dx;
		p.z += dz;
		p.y = Math.max( - 50, Math.min( 500, msg.y ) );
		p.ry = msg.ry;
		p.anim = String( msg.anim ?? 'idle' ).slice( 0, 16 );
		p.lastUpdate = now;

	}

	private onPickup( client: Client, msg: { itemId: string } ): void {

		const p = this.state.players.get( client.sessionId );
		const id = String( msg?.itemId ?? '' );
		const item = this.state.items.get( id );
		if ( ! p || ! item ) return;
		if ( Math.hypot( item.x - p.x, item.z - p.z ) > PICKUP_RANGE ) return;
		this.state.items.delete( id );
		this.broadcast( Msg.PickedUp, { itemId: id, by: client.sessionId, kind: item.kind } );
		if ( this.respawnSeconds > 0 ) this.clock.setTimeout( () => this.spawnItem( id ), this.respawnSeconds * 1000 );

	}

}

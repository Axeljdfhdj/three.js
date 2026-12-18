import type { Room, Client } from '@colyseus/sdk';
import { EventBus } from '../core/EventBus.ts';
import { Msg, type NetItem, type NetPlayer, type StateMessage } from './protocol.ts';

type SDK = typeof import( '@colyseus/sdk' );

export interface NetworkEvents {
	joined: { sessionId: string };
	left: { code: number };
	error: { code: number; message?: string };
	playerAdded: { sessionId: string; player: NetPlayer; isLocal: boolean };
	playerChanged: { sessionId: string; player: NetPlayer; isLocal: boolean };
	playerRemoved: { sessionId: string };
	itemAdded: { id: string; item: NetItem };
	itemRemoved: { id: string };
	message: { type: string | number; payload: unknown };
}

export interface ConnectOptions {
	/** Server URL, e.g. `ws://localhost:2567` (http(s) also accepted). */
	url: string;
	room?: string;
	/** Join options passed to the room's onJoin (name, color, ...). */
	options?: Record<string, unknown>;
	/** Outgoing state messages per second. Default 20. */
	sendRate?: number;
	/** Give up connecting after this many ms. Default 5000. */
	timeout?: number;
}

/**
 * Colyseus client wrapper for the toolkit's reference room (`server/GameRoom.ts`):
 * join / leave, typed player & item events from schema callbacks, throttled state
 * sending, RTT measurement. The SDK is imported lazily, so single-player games never load it.
 */
export class NetworkClient {

	readonly events = new EventBus<NetworkEvents>();
	client!: Client;
	room!: Room;
	sessionId = '';
	/** Smoothed round-trip time in ms. */
	rtt = 0;
	sendRate: number;
	private lastSend = 0;
	private lastSent = '';
	private pingTimer: ReturnType<typeof setInterval> | null = null;
	private sdk!: SDK;

	constructor( sendRate = 20 ) {

		this.sendRate = sendRate;

	}

	static async connect( options: ConnectOptions ): Promise<NetworkClient> {

		const net = new NetworkClient( options.sendRate );
		await net.connect( options );
		return net;

	}

	async connect( options: ConnectOptions ): Promise<void> {

		this.sdk = await import( '@colyseus/sdk' );
		const url = options.url.replace( /^ws/, 'http' );
		this.client = new this.sdk.Client( url );
		const timeout = options.timeout ?? 5000;
		const timedOut = new Promise<never>( ( _, reject ) => setTimeout( () => reject( new Error( `Connection to ${options.url} timed out` ) ), timeout ) );
		this.room = await Promise.race( [ this.client.joinOrCreate( options.room ?? 'game', options.options ?? {} ), timedOut ] );
		// joinOrCreate resolves before the first full state arrives (it is a separate message):
		// wait for it so `state` is complete when connect() returns.
		await Promise.race( [ new Promise<void>( ( resolve ) => this.room.onStateChange.once( () => resolve() ) ), timedOut ] );
		this.sessionId = this.room.sessionId;
		this.bind();
		this.events.emit( 'joined', { sessionId: this.sessionId } );

	}

	private bind(): void {

		const room = this.room;
		const $ = this.sdk.Callbacks.get( room ) as unknown as {
			onAdd( prop: string, cb: ( v: unknown, k: string ) => void ): () => void;
			onRemove( prop: string, cb: ( v: unknown, k: string ) => void ): () => void;
			onChange( instance: unknown, cb: () => void ): () => void;
		};

		// Callbacks fire synchronously for entities already in the room, i.e. before
		// `await connect()` returns. Queue those (in order) and flush on the next task so
		// listeners attached right after connecting still receive every player / item.
		let queue: ( () => void )[] | null = [];
		const emit = ( fn: () => void ) => queue ? queue.push( fn ) : fn();
		setTimeout( () => {

			const q = queue!;
			queue = null;
			for ( const fn of q ) fn();

		}, 0 );

		$.onAdd( 'players', ( p, sessionId ) => {

			const player = p as NetPlayer;
			const isLocal = sessionId === this.sessionId;
			emit( () => this.events.emit( 'playerAdded', { sessionId, player, isLocal } ) );
			$.onChange( player, () => emit( () => this.events.emit( 'playerChanged', { sessionId, player, isLocal } ) ) );

		} );
		$.onRemove( 'players', ( _p, sessionId ) => emit( () => this.events.emit( 'playerRemoved', { sessionId } ) ) );
		$.onAdd( 'items', ( item, id ) => emit( () => this.events.emit( 'itemAdded', { id, item: item as NetItem } ) ) );
		$.onRemove( 'items', ( _item, id ) => emit( () => this.events.emit( 'itemRemoved', { id } ) ) );

		room.onMessage( Msg.Pong, ( payload: { t: number } ) => {

			const sample = performance.now() - payload.t;
			this.rtt = this.rtt === 0 ? sample : this.rtt * 0.8 + sample * 0.2;

		} );
		room.onMessage( '*', ( type: string | number, payload: unknown ) => {

			if ( type !== Msg.Pong ) this.events.emit( 'message', { type, payload } );

		} );
		room.onLeave( ( code: number ) => {

			this.stopPing();
			this.events.emit( 'left', { code } );

		} );
		room.onError( ( code: number, message?: string ) => this.events.emit( 'error', { code, message } ) );

		this.pingTimer = setInterval( () => this.send( Msg.Ping, { t: performance.now() } ), 2000 );
		this.send( Msg.Ping, { t: performance.now() } );

	}

	get connected(): boolean {

		return !! this.room && this.room.connection?.isOpen !== false && this.sessionId !== '';

	}

	/** Current synchronized room state (schema instance). */
	get state(): { players: Map<string, NetPlayer>; items: Map<string, NetItem> } {

		return this.room.state as never;

	}

	send( type: string, payload?: unknown ): void {

		this.room?.send( type, payload );

	}

	/**
	 * Send own state, throttled to `sendRate` and skipped when unchanged.
	 * Call every frame; returns true if a message was sent.
	 */
	sendState( state: StateMessage, now = performance.now() ): boolean {

		if ( now - this.lastSend < 1000 / this.sendRate ) return false;
		const r = ( v: number ) => Math.round( v * 100 ) / 100;
		const msg = { x: r( state.x ), y: r( state.y ), z: r( state.z ), ry: r( state.ry ), anim: state.anim };
		const key = JSON.stringify( msg );
		if ( key === this.lastSent && now - this.lastSend < 1000 ) return false;
		this.lastSent = key;
		this.lastSend = now;
		this.send( Msg.State, msg );
		return true;

	}

	private stopPing(): void {

		if ( this.pingTimer ) clearInterval( this.pingTimer );
		this.pingTimer = null;

	}

	async leave(): Promise<void> {

		this.stopPing();
		await this.room?.leave( true );

	}

}

import { EventBus } from '../core/EventBus.ts';
import { createDefaultBackend, type StorageBackend } from './backends.ts';

/** Something that contributes a section to the save file. */
export interface Saveable<T = unknown> {
	save(): T;
	load( data: T ): void;
}

export interface SaveEnvelope {
	/** Game identifier — saves from other games are rejected. */
	game: string;
	/** Save format version (for migrations). */
	version: number;
	slot: string;
	timestamp: number;
	/** Free-form summary for slot lists (level name, play time, thumbnail data URI...). */
	meta: Record<string, unknown>;
	data: Record<string, unknown>;
	checksum: string;
}

export interface SlotInfo {
	slot: string;
	timestamp: number;
	version: number;
	meta: Record<string, unknown>;
}

export type Migration = ( data: Record<string, unknown> ) => Record<string, unknown>;

export interface SaveManagerOptions {
	/** Unique game id; used as storage key prefix. */
	gameId: string;
	/** Current save format version. Bump when the data shape changes and add a migration. */
	version?: number;
	/** `migrations[n]` upgrades data from version n to n + 1. */
	migrations?: Record<number, Migration>;
	backend?: StorageBackend;
}

export interface SaveEvents {
	saved: SlotInfo;
	loaded: SlotInfo;
	error: { slot: string; error: Error };
}

/** FNV-1a over the JSON string: detects corruption / casual tampering (not cryptographic). */
export function checksum( s: string ): string {

	let h = 0x811c9dc5;
	for ( let i = 0; i < s.length; i ++ ) {

		h ^= s.charCodeAt( i );
		h = Math.imul( h, 0x01000193 );

	}

	return ( h >>> 0 ).toString( 16 ).padStart( 8, '0' );

}

/**
 * Versioned, slot-based save system. Register `Saveable` sections (player, inventory,
 * world, quests...), then `save('slot1')` / `load('slot1')`. Handles migrations between
 * versions, checksum validation, autosave, and JSON export / import for backups.
 */
export class SaveManager {

	readonly events = new EventBus<SaveEvents>();
	readonly gameId: string;
	readonly version: number;
	backend: StorageBackend;
	private sections = new Map<string, Saveable>();
	private migrations: Record<number, Migration>;
	private autosaveTimer: ReturnType<typeof setInterval> | null = null;

	constructor( options: SaveManagerOptions ) {

		this.gameId = options.gameId;
		this.version = options.version ?? 1;
		this.migrations = options.migrations ?? {};
		this.backend = options.backend ?? createDefaultBackend();

	}

	register<T>( key: string, saveable: Saveable<T> ): void {

		this.sections.set( key, saveable as Saveable );

	}

	unregister( key: string ): void {

		this.sections.delete( key );

	}

	private key( slot: string ): string {

		return `${this.gameId}:save:${slot}`;

	}

	/** Collect all sections into an envelope (without writing it). */
	snapshot( slot = 'snapshot', meta: Record<string, unknown> = {} ): SaveEnvelope {

		const data: Record<string, unknown> = {};
		for ( const [ k, s ] of this.sections ) data[ k ] = s.save();
		const json = JSON.stringify( data );
		return { game: this.gameId, version: this.version, slot, timestamp: Date.now(), meta, data: JSON.parse( json ), checksum: checksum( json ) };

	}

	async save( slot: string, meta: Record<string, unknown> = {} ): Promise<SlotInfo> {

		const env = this.snapshot( slot, meta );
		await this.backend.set( this.key( slot ), JSON.stringify( env ) );
		const info = { slot, timestamp: env.timestamp, version: env.version, meta };
		this.events.emit( 'saved', info );
		return info;

	}

	/** Parse, validate and migrate an envelope; throws on problems. */
	parse( raw: string ): SaveEnvelope {

		const env = JSON.parse( raw ) as SaveEnvelope;
		if ( env.game !== this.gameId ) throw new Error( `Save belongs to "${env.game}", not "${this.gameId}"` );
		if ( checksum( JSON.stringify( env.data ) ) !== env.checksum ) throw new Error( 'Save data is corrupted (checksum mismatch)' );
		if ( env.version > this.version ) throw new Error( `Save version ${env.version} is newer than the game (${this.version})` );
		let data = env.data;
		for ( let v = env.version; v < this.version; v ++ ) {

			const m = this.migrations[ v ];
			if ( ! m ) throw new Error( `No migration from save version ${v} to ${v + 1}` );
			data = m( data );

		}

		return { ...env, data, version: this.version };

	}

	/** Apply a parsed envelope to registered sections (missing sections are skipped). */
	apply( env: SaveEnvelope ): void {

		for ( const [ k, s ] of this.sections ) if ( k in env.data ) s.load( env.data[ k ] );

	}

	async load( slot: string ): Promise<SlotInfo | null> {

		try {

			const raw = await this.backend.get( this.key( slot ) );
			if ( raw === null ) return null;
			const env = this.parse( raw );
			this.apply( env );
			const info = { slot, timestamp: env.timestamp, version: env.version, meta: env.meta };
			this.events.emit( 'loaded', info );
			return info;

		} catch ( e ) {

			const error = e instanceof Error ? e : new Error( String( e ) );
			this.events.emit( 'error', { slot, error } );
			throw error;

		}

	}

	async exists( slot: string ): Promise<boolean> {

		return ( await this.backend.get( this.key( slot ) ) ) !== null;

	}

	async delete( slot: string ): Promise<void> {

		await this.backend.delete( this.key( slot ) );

	}

	/** All slots, newest first. Corrupted slots are skipped. */
	async list(): Promise<SlotInfo[]> {

		const prefix = `${this.gameId}:save:`;
		const out: SlotInfo[] = [];
		for ( const k of await this.backend.keys( prefix ) ) {

			try {

				const env = JSON.parse( ( await this.backend.get( k ) )! ) as SaveEnvelope;
				out.push( { slot: k.slice( prefix.length ), timestamp: env.timestamp, version: env.version, meta: env.meta } );

			} catch { /* skip */ }

		}

		return out.sort( ( a, b ) => b.timestamp - a.timestamp );

	}

	/** Save to `slot` every `seconds`. Returns a stop function. */
	startAutosave( seconds = 60, slot = 'autosave', meta?: () => Record<string, unknown> ): () => void {

		this.stopAutosave();
		this.autosaveTimer = setInterval( () => {

			this.save( slot, meta?.() ).catch( ( error ) => this.events.emit( 'error', { slot, error } ) );

		}, seconds * 1000 );
		return () => this.stopAutosave();

	}

	stopAutosave(): void {

		if ( this.autosaveTimer ) clearInterval( this.autosaveTimer );
		this.autosaveTimer = null;

	}

	/** JSON string of a slot, for "export save" buttons. */
	async exportSlot( slot: string ): Promise<string | null> {

		return this.backend.get( this.key( slot ) );

	}

	/** Validate and store an exported save into a slot. */
	async importSlot( slot: string, json: string ): Promise<void> {

		const env = this.parse( json );
		const data = JSON.stringify( env.data );
		await this.backend.set( this.key( slot ), JSON.stringify( { ...env, slot, checksum: checksum( data ) } ) );

	}

	/** Trigger a browser download of a slot. */
	async download( slot: string, filename = `${this.gameId}-${slot}.json` ): Promise<void> {

		const json = await this.exportSlot( slot );
		if ( ! json ) return;
		const a = document.createElement( 'a' );
		a.href = URL.createObjectURL( new Blob( [ json ], { type: 'application/json' } ) );
		a.download = filename;
		a.click();
		setTimeout( () => URL.revokeObjectURL( a.href ), 1000 );

	}

}

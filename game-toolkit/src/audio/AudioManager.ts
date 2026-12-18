import { Howl, Howler } from 'howler';
import { Vector3, type Object3D, type Camera } from 'three';
import type { Game, System } from '../core/Game.ts';

export type AudioBus = 'master' | 'music' | 'sfx' | 'ui' | 'ambient' | 'voice';

export interface SoundDefinition {
	/** One or more URLs / data URIs (first playable wins). */
	src: string | string[];
	/** Needed when URLs have no extension (data URIs, blob URLs). e.g. ['wav']. */
	format?: string[];
	bus?: Exclude<AudioBus, 'master'>;
	volume?: number;
	loop?: boolean;
	/** Stream long files with HTML5 Audio instead of decoding fully (music). */
	stream?: boolean;
	sprite?: Record<string, [ number, number ] | [ number, number, boolean ]>;
	/** 3D panner settings for positional playback. */
	refDistance?: number;
	maxDistance?: number;
	rolloff?: number;
}

export interface PlayOptions {
	volume?: number;
	/** Playback rate (pitch). */
	rate?: number;
	/** Random +- variation added to rate (0.08 = ±8%) to avoid repetitive SFX. */
	rateJitter?: number;
	/** World position for 3D sound. */
	position?: Vector3;
	/** Follow an object every frame (3D). */
	follow?: Object3D;
	loop?: boolean;
	sprite?: string;
	/** Fade in over seconds. */
	fadeIn?: number;
}

interface Entry {
	howl: Howl;
	def: SoundDefinition;
}

const _pos = new Vector3();
const _fwd = new Vector3();
const _up = new Vector3();

/**
 * Howler.js wrapper: named sounds, volume buses (master / music / sfx / ui / ambient / voice),
 * 3D positional audio bound to the three.js camera, followers for moving emitters,
 * music cross-fades and automatic mute while paused (optional).
 */
export class AudioManager implements System {

	readonly name = 'audio';
	priority = 960;
	readonly sounds = new Map<string, Entry>();
	readonly busVolumes: Record<AudioBus, number> = { master: 1, music: 0.6, sfx: 1, ui: 0.8, ambient: 0.7, voice: 1 };
	/** Pause all non-UI sounds while the game is paused. Default true. */
	pauseWithGame = true;
	private followers = new Map<number, { id: string; object: Object3D }>();
	private playing = new Map<number, { id: string; base: number }>();
	private music: { id: string; soundId: number } | null = null;
	private camera?: Camera;

	init( game: Game ): void {

		this.camera = game.camera;
		Howler.volume( this.busVolumes.master );
		game.events.on( 'pause', () => {

			if ( this.pauseWithGame ) this.forEachPlaying( ( e, sid ) => e.def.bus !== 'ui' && e.def.bus !== 'music' && e.howl.pause( sid ) );

		} );
		game.events.on( 'resume', () => {

			if ( this.pauseWithGame ) this.forEachPlaying( ( e, sid ) => e.def.bus !== 'ui' && e.def.bus !== 'music' && ! e.howl.playing( sid ) && e.howl.play( sid ) );

		} );

	}

	/** Register and load a sound. Resolves when decoded (or rejects on load error). */
	load( id: string, def: SoundDefinition ): Promise<void> {

		return new Promise( ( resolve, reject ) => {

			const howl = new Howl( {
				src: Array.isArray( def.src ) ? def.src : [ def.src ],
				format: def.format,
				loop: def.loop ?? false,
				volume: def.volume ?? 1,
				html5: def.stream ?? false,
				sprite: def.sprite as Record<string, [ number, number ]> | undefined,
				onload: () => resolve(),
				onloaderror: ( _sid, err ) => reject( new Error( `Audio "${id}" failed to load: ${err}` ) )
			} );
			this.sounds.set( id, { howl, def } );

		} );

	}

	/** Load several sounds in parallel. */
	loadAll( defs: Record<string, SoundDefinition> ): Promise<void[]> {

		return Promise.all( Object.entries( defs ).map( ( [ id, d ] ) => this.load( id, d ) ) );

	}

	has( id: string ): boolean {

		return this.sounds.has( id );

	}

	private effectiveVolume( def: SoundDefinition, volume = 1 ): number {

		return ( def.volume ?? 1 ) * volume * this.busVolumes[ def.bus ?? 'sfx' ];

	}

	/** Play a sound; returns Howler's sound id (or -1 if unknown). */
	play( id: string, options: PlayOptions = {} ): number {

		const entry = this.sounds.get( id );
		if ( ! entry ) return - 1;
		const { howl, def } = entry;
		const sid = howl.play( options.sprite as string );
		const base = options.volume ?? 1;
		const vol = this.effectiveVolume( def, base );
		if ( options.fadeIn ) {

			howl.volume( 0, sid );
			howl.fade( 0, vol, options.fadeIn * 1000, sid );

		} else howl.volume( vol, sid );
		const rate = ( options.rate ?? 1 ) + ( options.rateJitter ? ( Math.random() * 2 - 1 ) * options.rateJitter : 0 );
		if ( rate !== 1 ) howl.rate( rate, sid );
		if ( options.loop !== undefined ) howl.loop( options.loop, sid );

		const spatial = options.position ?? options.follow?.getWorldPosition( _pos );
		if ( spatial ) {

			howl.pannerAttr( {
				panningModel: 'HRTF', distanceModel: 'inverse', refDistance: def.refDistance ?? 2,
				maxDistance: def.maxDistance ?? 60, rolloffFactor: def.rolloff ?? 1.2, coneInnerAngle: 360, coneOuterAngle: 360, coneOuterGain: 0
			}, sid );
			howl.pos( spatial.x, spatial.y, spatial.z, sid );
			if ( options.follow ) this.followers.set( sid, { id, object: options.follow } );

		}

		this.playing.set( sid, { id, base } );
		howl.once( 'end', () => {

			if ( ! howl.loop( sid ) ) {

				this.playing.delete( sid );
				this.followers.delete( sid );

			}

		}, sid );
		return sid;

	}

	stop( id: string, soundId?: number, fadeOut = 0 ): void {

		const e = this.sounds.get( id );
		if ( ! e ) return;
		if ( fadeOut > 0 && soundId !== undefined ) {

			e.howl.fade( e.howl.volume( soundId ) as number, 0, fadeOut * 1000, soundId );
			e.howl.once( 'fade', () => e.howl.stop( soundId ), soundId );

		} else e.howl.stop( soundId );
		if ( soundId !== undefined ) {

			this.playing.delete( soundId );
			this.followers.delete( soundId );

		}

	}

	/** Cross-fade to a music track (looping). Same track = no-op. */
	playMusic( id: string, fade = 1.5 ): void {

		if ( this.music?.id === id ) return;
		if ( this.music ) this.stop( this.music.id, this.music.soundId, fade );
		const sid = this.play( id, { loop: true, fadeIn: fade } );
		this.music = sid >= 0 ? { id, soundId: sid } : null;

	}

	stopMusic( fade = 1 ): void {

		if ( ! this.music ) return;
		this.stop( this.music.id, this.music.soundId, fade );
		this.music = null;

	}

	get currentMusic(): string | null {

		return this.music?.id ?? null;

	}

	setBusVolume( bus: AudioBus, volume: number ): void {

		this.busVolumes[ bus ] = Math.max( 0, Math.min( 1, volume ) );
		if ( bus === 'master' ) {

			Howler.volume( this.busVolumes.master );
			return;

		}

		for ( const [ sid, p ] of this.playing ) {

			const e = this.sounds.get( p.id );
			if ( e && ( e.def.bus ?? 'sfx' ) === bus ) e.howl.volume( this.effectiveVolume( e.def, p.base ), sid );

		}

	}

	setMuted( muted: boolean ): void {

		Howler.mute( muted );

	}

	/** True once the browser allows audio (after the first user gesture). */
	get unlocked(): boolean {

		return Howler.ctx?.state === 'running';

	}

	get playingCount(): number {

		return this.playing.size;

	}

	private forEachPlaying( fn: ( e: Entry, sid: number ) => void ): void {

		for ( const [ sid, p ] of this.playing ) {

			const e = this.sounds.get( p.id );
			if ( e ) fn( e, sid );

		}

	}

	/** Update listener from the camera and positions of followed emitters. */
	lateUpdate(): void {

		if ( this.camera && Howler.ctx ) {

			this.camera.getWorldPosition( _pos );
			this.camera.getWorldDirection( _fwd );
			_up.set( 0, 1, 0 ).applyQuaternion( this.camera.quaternion );
			Howler.pos( _pos.x, _pos.y, _pos.z );
			Howler.orientation( _fwd.x, _fwd.y, _fwd.z, _up.x, _up.y, _up.z );

		}

		for ( const [ sid, f ] of this.followers ) {

			const e = this.sounds.get( f.id );
			if ( ! e ) continue;
			f.object.getWorldPosition( _pos );
			e.howl.pos( _pos.x, _pos.y, _pos.z, sid );

		}

	}

	dispose(): void {

		for ( const { howl } of this.sounds.values() ) howl.unload();
		this.sounds.clear();
		this.playing.clear();
		this.followers.clear();

	}

}

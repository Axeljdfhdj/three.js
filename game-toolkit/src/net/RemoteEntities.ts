import type { Object3D } from 'three';
import { SnapshotBuffer } from './SnapshotBuffer.ts';
import type { NetPlayer } from './protocol.ts';

type Pose = { x: number; y: number; z: number; ry: number; anim: string };

export interface RemoteEntity {
	id: string;
	object: Object3D;
	buffer: SnapshotBuffer<Pose>;
	/** Last interpolated animation state. */
	anim: string;
	data: NetPlayer;
}

/**
 * Keeps a three.js object per remote player and moves it smoothly by interpolating
 * buffered network snapshots `delay` seconds in the past.
 */
export class RemoteEntities {

	readonly entities = new Map<string, RemoteEntity>();
	/** Interpolation delay in seconds (≈ 2 server patches). Default 0.1. */
	delay: number;
	private create: ( id: string, data: NetPlayer ) => Object3D;
	private destroy: ( entity: RemoteEntity ) => void;
	private onAnim?: ( entity: RemoteEntity, anim: string ) => void;

	constructor( options: { create: ( id: string, data: NetPlayer ) => Object3D; destroy?: ( entity: RemoteEntity ) => void; onAnimation?: ( entity: RemoteEntity, anim: string ) => void; delay?: number } ) {

		this.create = options.create;
		this.destroy = options.destroy ?? ( ( e ) => e.object.removeFromParent() );
		this.onAnim = options.onAnimation;
		this.delay = options.delay ?? 0.1;

	}

	/** Add or update from a network player state. `now` in seconds. */
	upsert( id: string, data: NetPlayer, now = performance.now() / 1000 ): RemoteEntity {

		let e = this.entities.get( id );
		if ( ! e ) {

			e = { id, object: this.create( id, data ), buffer: new SnapshotBuffer<Pose>( { angleKeys: [ 'ry' ] } ), anim: '', data };
			this.entities.set( id, e );

		}

		e.data = data;
		e.buffer.push( now, { x: data.x, y: data.y, z: data.z, ry: data.ry, anim: data.anim } );
		return e;

	}

	remove( id: string ): void {

		const e = this.entities.get( id );
		if ( ! e ) return;
		this.destroy( e );
		this.entities.delete( id );

	}

	update( now = performance.now() / 1000 ): void {

		for ( const e of this.entities.values() ) {

			const s = e.buffer.sample( now - this.delay );
			if ( ! s ) continue;
			e.object.position.set( s.x, s.y, s.z );
			e.object.rotation.y = s.ry;
			if ( s.anim !== e.anim ) {

				e.anim = s.anim;
				this.onAnim?.( e, s.anim );

			}

		}

	}

	clear(): void {

		for ( const id of [ ...this.entities.keys() ] ) this.remove( id );

	}

}

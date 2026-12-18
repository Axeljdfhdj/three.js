import { Euler, Quaternion } from 'three';
import type { CameraPose } from './types.ts';

const _e = new Euler();
const _q = new Quaternion();

/**
 * Trauma-based screen shake (Squirrel Eiserloh, GDC 2016): shake = trauma², rotational
 * offsets from smooth layered sines, so it is frame-rate independent and never jerky.
 */
export class CameraShake {

	trauma = 0;
	/** Trauma lost per second. */
	decay = 1.2;
	maxAngle = 0.08;
	maxOffset = 0.15;
	frequency = 18;
	private time = 0;

	add( amount: number ): void {

		this.trauma = Math.min( 1, this.trauma + amount );

	}

	apply( dt: number, pose: CameraPose ): void {

		if ( this.trauma <= 0 ) return;
		this.time += dt;
		const s = this.trauma * this.trauma;
		const t = this.time * this.frequency;
		const n = ( seed: number ) => Math.sin( t * 1.0 + seed ) * 0.5 + Math.sin( t * 2.3 + seed * 1.7 ) * 0.3 + Math.sin( t * 4.1 + seed * 2.9 ) * 0.2;
		_e.set( n( 1 ) * this.maxAngle * s, n( 2 ) * this.maxAngle * s, n( 3 ) * this.maxAngle * s );
		pose.quaternion.multiply( _q.setFromEuler( _e ) );
		pose.position.x += n( 4 ) * this.maxOffset * s;
		pose.position.y += n( 5 ) * this.maxOffset * s;
		this.trauma = Math.max( 0, this.trauma - this.decay * dt );

	}

}

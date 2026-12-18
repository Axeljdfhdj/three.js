import { Vector3 } from 'three';

const _delta = new Vector3();

/**
 * Move `current` toward `target` by at most `acceleration * dt` (m/s²). Mutates and returns `current`.
 * Linear acceleration gives crisp, predictable game feel and is frame-rate independent.
 */
export function accelerate( current: Vector3, target: Vector3, acceleration: number, dt: number ): Vector3 {

	_delta.subVectors( target, current );
	const len = _delta.length();
	const max = acceleration * dt;
	if ( len <= max || len < 1e-6 ) return current.copy( target );
	return current.addScaledVector( _delta, max / len );

}

/**
 * World-space wish direction from 2D input (x = right, y = forward) and a camera yaw
 * (three.js convention: yaw 0 looks down -Z). Result is in the XZ plane, length 0..1.
 */
export function wishDirection( input: { x: number; y: number }, yaw: number, out = new Vector3() ): Vector3 {

	const s = Math.sin( yaw );
	const c = Math.cos( yaw );
	// forward = (-s, 0, -c); right = (c, 0, -s)
	out.set( - s * input.y + c * input.x, 0, - c * input.y - s * input.x );
	const len = out.length();
	if ( len > 1 ) out.divideScalar( len );
	return out;

}

/** Initial vertical speed needed to reach `height` under gravity `g` (positive). */
export function jumpSpeedForHeight( height: number, g: number ): number {

	return Math.sqrt( 2 * Math.abs( g ) * height );

}

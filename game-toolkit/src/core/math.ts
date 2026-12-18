import { MathUtils, Vector3, Quaternion } from 'three';

export const clamp = MathUtils.clamp;
export const lerp = MathUtils.lerp;

/**
 * Frame-rate independent exponential smoothing factor.
 * `value = lerp(value, target, damp(lambda, dt))` converges at the same speed for any dt.
 */
export function dampFactor( lambda: number, dt: number ): number {

	return 1 - Math.exp( - lambda * dt );

}

export function damp( current: number, target: number, lambda: number, dt: number ): number {

	return lerp( current, target, dampFactor( lambda, dt ) );

}

export function dampVector3( current: Vector3, target: Vector3, lambda: number, dt: number ): Vector3 {

	return current.lerp( target, dampFactor( lambda, dt ) );

}

export function dampQuaternion( current: Quaternion, target: Quaternion, lambda: number, dt: number ): Quaternion {

	return current.slerp( target, dampFactor( lambda, dt ) );

}

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle( a: number ): number {

	a = ( a + Math.PI ) % ( Math.PI * 2 );
	if ( a < 0 ) a += Math.PI * 2;
	return a - Math.PI;

}

/** Shortest-path angle interpolation. */
export function lerpAngle( a: number, b: number, t: number ): number {

	return a + wrapAngle( b - a ) * t;

}

export function dampAngle( current: number, target: number, lambda: number, dt: number ): number {

	return lerpAngle( current, target, dampFactor( lambda, dt ) );

}

export function remap( v: number, inMin: number, inMax: number, outMin: number, outMax: number ): number {

	return outMin + ( ( v - inMin ) / ( inMax - inMin ) ) * ( outMax - outMin );

}

export function smoothstep( edge0: number, edge1: number, x: number ): number {

	const t = clamp( ( x - edge0 ) / ( edge1 - edge0 ), 0, 1 );
	return t * t * ( 3 - 2 * t );

}

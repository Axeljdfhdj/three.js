import { Euler, Matrix4, Vector3, type Object3D } from 'three';
import { damp, dampAngle, dampVector3 } from '../core/math.ts';
import type { CameraCollisionFn, CameraMode, CameraPose, LookSource } from './types.ts';

export interface ThirdPersonCameraOptions {
	/** Object to follow, or a function returning the follow point. */
	target: Object3D | ( () => Vector3 );
	look?: LookSource;
	distance?: number;
	minDistance?: number;
	maxDistance?: number;
	/** Pivot height above the target origin. Default 1.5. */
	height?: number;
	/** Over-the-shoulder lateral offset (+ = right). Default 0.5. */
	shoulder?: number;
	minPitch?: number;
	maxPitch?: number;
	fov?: number;
	/** Follow smoothing (higher = snappier). Default 14. */
	followLambda?: number;
	/** Collision test (e.g. a physics raycast). Pulls the camera in front of walls. */
	collision?: CameraCollisionFn;
	/** Gap kept from walls. Default 0.25. */
	collisionMargin?: number;
	/** Rotate behind the target's facing when there is no look input. Default false. */
	autoRecenter?: boolean;
	/** Zoom step per wheel notch. Default 0.6. */
	zoomStep?: number;
}

const _pivot = new Vector3();
const _desired = new Vector3();
const _dir = new Vector3();
const _right = new Vector3();
const _euler = new Euler( 0, 0, 0, 'YXZ' );
const _m = new Matrix4();
const _up = new Vector3( 0, 1, 0 );

/**
 * Orbiting follow camera with zoom, shoulder offset, wall collision and optional
 * auto-recentering. Pitch is positive when looking down onto the target.
 */
export class ThirdPersonCamera implements CameraMode {

	readonly name = 'thirdPerson';
	yaw = 0;
	pitch = 0.3;
	look?: LookSource;
	target: Object3D | ( () => Vector3 );
	distance: number;
	minDistance: number;
	maxDistance: number;
	height: number;
	shoulder: number;
	minPitch: number;
	maxPitch: number;
	fov: number;
	followLambda: number;
	collision?: CameraCollisionFn;
	collisionMargin: number;
	autoRecenter: boolean;
	zoomStep: number;
	/** Optional point to keep framed (lock-on). Camera yaw tracks it. */
	lockOn: Vector3 | null = null;

	private smoothPivot = new Vector3();
	private currentDistance: number;
	private idleTime = 0;
	private initialized = false;

	constructor( options: ThirdPersonCameraOptions ) {

		this.target = options.target;
		this.look = options.look;
		this.distance = options.distance ?? 4.5;
		this.minDistance = options.minDistance ?? 1.5;
		this.maxDistance = options.maxDistance ?? 12;
		this.height = options.height ?? 1.5;
		this.shoulder = options.shoulder ?? 0.5;
		this.minPitch = options.minPitch ?? - 0.6;
		this.maxPitch = options.maxPitch ?? 1.2;
		this.fov = options.fov ?? 65;
		this.followLambda = options.followLambda ?? 14;
		this.collision = options.collision;
		this.collisionMargin = options.collisionMargin ?? 0.25;
		this.autoRecenter = options.autoRecenter ?? false;
		this.zoomStep = options.zoomStep ?? 0.6;
		this.currentDistance = this.distance;

	}

	private targetPoint( out: Vector3 ): Vector3 {

		if ( typeof this.target === 'function' ) return out.copy( this.target() );
		return this.target.getWorldPosition( out );

	}

	enter( from: CameraPose ): void {

		this.targetPoint( this.smoothPivot ).y += this.height;
		// Keep the current viewing direction so the switch is seamless.
		_dir.subVectors( this.smoothPivot, from.position );
		if ( _dir.lengthSq() > 1e-4 ) {

			this.yaw = Math.atan2( - _dir.x, - _dir.z );
			this.pitch = Math.min( this.maxPitch, Math.max( this.minPitch, Math.asin( Math.min( 1, Math.max( - 1, - _dir.normalize().y ) ) ) ) );

		}

		this.initialized = true;

	}

	update( dt: number, out: CameraPose ): void {

		if ( ! this.initialized ) {

			this.targetPoint( this.smoothPivot ).y += this.height;
			this.initialized = true;

		}

		if ( this.look ) {

			const l = this.look.getLook();
			this.yaw += l.yaw;
			this.pitch = Math.min( this.maxPitch, Math.max( this.minPitch, this.pitch - l.pitch ) );
			const wheel = this.look.getWheel?.() ?? 0;
			if ( wheel ) this.distance = Math.min( this.maxDistance, Math.max( this.minDistance, this.distance + wheel * this.zoomStep ) );
			this.idleTime = l.yaw === 0 && l.pitch === 0 ? this.idleTime + dt : 0;

		}

		this.targetPoint( _pivot ).y += this.height;
		dampVector3( this.smoothPivot, _pivot, this.followLambda, dt );

		if ( this.lockOn ) {

			_dir.subVectors( this.lockOn, this.smoothPivot );
			this.yaw = dampAngle( this.yaw, Math.atan2( - _dir.x, - _dir.z ), 8, dt );

		} else if ( this.autoRecenter && this.idleTime > 1.5 && typeof this.target !== 'function' ) {

			_euler.setFromQuaternion( this.target.quaternion, 'YXZ' );
			this.yaw = dampAngle( this.yaw, _euler.y + Math.PI, 2, dt );

		}

		// Offset direction from pivot to camera.
		const cp = Math.cos( this.pitch );
		_dir.set( Math.sin( this.yaw ) * cp, Math.sin( this.pitch ), Math.cos( this.yaw ) * cp );
		_right.set( Math.cos( this.yaw ), 0, - Math.sin( this.yaw ) );
		const pivot = _pivot.copy( this.smoothPivot ).addScaledVector( _right, this.shoulder );

		let maxDist = this.distance;
		if ( this.collision ) {

			const hit = this.collision( pivot, _dir, this.distance + this.collisionMargin );
			if ( hit !== null ) maxDist = Math.max( 0.2, hit - this.collisionMargin );

		}

		// Pull in instantly when blocked, ease back out.
		this.currentDistance = maxDist < this.currentDistance ? maxDist : damp( this.currentDistance, maxDist, 4, dt );
		_desired.copy( pivot ).addScaledVector( _dir, this.currentDistance );

		out.position.copy( _desired );
		_m.lookAt( _desired, pivot, _up );
		out.quaternion.setFromRotationMatrix( _m );
		out.fov = this.fov;

	}

}

import { Euler, Vector3 } from 'three';
import type { CameraMode, CameraPose, LookSource } from './types.ts';

export interface FirstPersonCameraOptions {
	/** Returns the world-space eye position each frame. */
	eye: () => Vector3;
	look?: LookSource;
	fov?: number;
	minPitch?: number;
	maxPitch?: number;
	/** Head-bob amplitude in meters at full intensity. Default 0.045. */
	bobAmplitude?: number;
	/** Steps per second at full intensity. Default 1.8 (two bobs per stride). */
	bobFrequency?: number;
}

const _euler = new Euler( 0, 0, 0, 'YXZ' );
const _right = new Vector3();

/** Mouse/stick look camera at an eye point, with head-bob, landing dip and lean. */
export class FirstPersonCamera implements CameraMode {

	readonly name = 'firstPerson';
	yaw = 0;
	pitch = 0;
	fov: number;
	look?: LookSource;
	eye: () => Vector3;
	minPitch: number;
	maxPitch: number;
	/** 0..1, set by the movement controller from ground speed. */
	bobIntensity = 0;
	bobAmplitude: number;
	bobFrequency: number;
	/** Lean angle in radians (+ = right). */
	lean = 0;
	private bobPhase = 0;
	private dip = 0;

	constructor( options: FirstPersonCameraOptions ) {

		this.eye = options.eye;
		this.look = options.look;
		this.fov = options.fov ?? 75;
		this.minPitch = options.minPitch ?? - Math.PI / 2 + 0.05;
		this.maxPitch = options.maxPitch ?? Math.PI / 2 - 0.05;
		this.bobAmplitude = options.bobAmplitude ?? 0.045;
		this.bobFrequency = options.bobFrequency ?? 1.8;

	}

	/** Brief downward dip, e.g. on landing. `amount` in meters. */
	addDip( amount: number ): void {

		this.dip = Math.min( 0.3, this.dip + amount );

	}

	enter( from: CameraPose ): void {

		_euler.setFromQuaternion( from.quaternion, 'YXZ' );
		this.yaw = _euler.y;
		this.pitch = _euler.x;

	}

	update( dt: number, out: CameraPose ): void {

		if ( this.look ) {

			const l = this.look.getLook();
			this.yaw += l.yaw;
			this.pitch = Math.min( this.maxPitch, Math.max( this.minPitch, this.pitch + l.pitch ) );

		}

		this.bobPhase += dt * this.bobFrequency * Math.PI * 2 * ( this.bobIntensity > 0.05 ? 1 : 0 );
		const bobY = Math.abs( Math.sin( this.bobPhase ) ) * this.bobAmplitude * this.bobIntensity;
		const bobX = Math.cos( this.bobPhase ) * this.bobAmplitude * 0.5 * this.bobIntensity;
		this.dip = Math.max( 0, this.dip - dt * 0.8 );

		_euler.set( this.pitch, this.yaw, - this.lean, 'YXZ' );
		out.quaternion.setFromEuler( _euler );
		_right.set( 1, 0, 0 ).applyQuaternion( out.quaternion );
		out.position.copy( this.eye() ).addScaledVector( _right, bobX );
		out.position.y += bobY - this.dip;
		out.fov = this.fov;

	}

}

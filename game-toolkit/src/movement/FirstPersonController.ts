import type { Vector3 } from 'three';
import type { FirstPersonCamera } from '../camera/FirstPersonCamera.ts';
import { CharacterController, type CharacterControllerOptions } from './CharacterController.ts';

export interface FirstPersonControllerOptions extends Omit<CharacterControllerOptions, 'yaw'> {
	camera: FirstPersonCamera;
	eyeHeight?: number;
	crouchEyeHeight?: number;
}

/**
 * First-person movement: moves relative to the FirstPersonCamera's yaw, feeds head-bob
 * and landing dip back into the camera. Point the camera's `eye` at `controller.eyePosition`.
 */
export class FirstPersonController extends CharacterController {

	override readonly name = 'firstPersonController';
	readonly camera: FirstPersonCamera;
	eyeHeight: number;
	crouchEyeHeight: number;
	private currentEye: number;
	private eye: Vector3;

	constructor( options: FirstPersonControllerOptions ) {

		super( { ...options, yaw: () => options.camera.yaw } );
		this.camera = options.camera;
		this.eyeHeight = options.eyeHeight ?? 1.65;
		this.crouchEyeHeight = options.crouchEyeHeight ?? 1.0;
		this.currentEye = this.eyeHeight;
		this.eye = this.motor.position.clone();
		this.events.on( 'land', ( { fallSpeed } ) => this.camera.addDip( Math.min( 0.25, fallSpeed * 0.015 ) ) );

	}

	/** Eye position (feet + smoothed eye height). */
	get eyePosition(): Vector3 {

		return this.eye.copy( this.motor.position ).setY( this.motor.position.y + this.currentEye );

	}

	override update( dt: number ): void {

		super.update( dt );
		const target = this.crouching ? this.crouchEyeHeight : this.eyeHeight;
		this.currentEye += ( target - this.currentEye ) * Math.min( 1, dt * 10 );
		this.camera.bobIntensity = this.motor.grounded ? this.speedRatio : 0;

	}

}

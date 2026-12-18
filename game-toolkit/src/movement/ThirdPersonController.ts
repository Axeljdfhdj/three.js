import { type Object3D } from 'three';
import { dampAngle } from '../core/math.ts';
import { CharacterController, type CharacterControllerOptions } from './CharacterController.ts';

export interface ThirdPersonControllerOptions extends CharacterControllerOptions {
	/** Visual model that follows the motor and turns toward the movement direction. */
	model: Object3D;
	/** Turn speed (higher = snappier). Default 12. */
	turnLambda?: number;
	/** Extra yaw added to the model's facing (if the asset faces +X etc). Default 0 (asset faces +Z). */
	modelYawOffset?: number;
}

/**
 * Third-person movement: camera-relative input, model follows the (interpolated) motor
 * position and rotates toward movement. Set `strafe = true` (e.g. while aiming) to face the
 * camera direction instead.
 */
export class ThirdPersonController extends CharacterController {

	override readonly name = 'thirdPersonController';
	model: Object3D;
	turnLambda: number;
	modelYawOffset: number;
	strafe = false;
	facing = 0;

	constructor( options: ThirdPersonControllerOptions ) {

		super( options );
		this.model = options.model;
		this.turnLambda = options.turnLambda ?? 12;
		this.modelYawOffset = options.modelYawOffset ?? 0;
		this.facing = this.model.rotation.y;

	}

	/** Runs in lateUpdate so the model uses this frame's interpolated physics position. */
	lateUpdate( dt: number ): void {

		this.model.position.copy( this.motor.position );
		let target = this.facing;
		if ( this.strafe ) target = this.yaw() + Math.PI;
		else if ( this.speedRatio > 0.05 ) target = Math.atan2( this.moveDirection.x, this.moveDirection.z );
		this.facing = dampAngle( this.facing, target, this.turnLambda, dt );
		this.model.rotation.y = this.facing + this.modelYawOffset;

	}

}

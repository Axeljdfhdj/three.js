import { Vector3 } from 'three';
import { EventBus } from '../core/EventBus.ts';
import type { System } from '../core/Game.ts';
import { accelerate, wishDirection } from './kinematics.ts';
import type { CharacterMotor, MovementInput, MoveState } from './types.ts';

export interface CharacterControllerOptions {
	input: MovementInput;
	motor: CharacterMotor;
	/** Camera yaw for camera-relative movement (e.g. `() => director.yaw`). */
	yaw: () => number;
	walkSpeed?: number;
	runSpeed?: number;
	crouchSpeed?: number;
	jumpSpeed?: number;
	groundAcceleration?: number;
	airAcceleration?: number;
	/** Seconds a jump press is remembered before landing. Default 0.15. */
	jumpBuffer?: number;
	/** Meters per footstep event. Default 1.6 (walk) – scaled up when running. */
	strideLength?: number;
	/** Sprint by default (hold sprint to walk) — common on gamepads. Default false. */
	alwaysRun?: boolean;
	/** Crouch toggles instead of hold. Default false. */
	crouchToggle?: boolean;
}

export interface CharacterEvents {
	jump: void;
	land: { fallSpeed: number };
	footstep: { running: boolean };
	state: { from: MoveState; to: MoveState };
}

const _wish = new Vector3();
const _target = new Vector3();

/**
 * Shared movement logic for first- and third-person controllers: camera-relative input,
 * acceleration, sprint / crouch / buffered jump, footstep and landing events, and a
 * `state` string suitable for driving animations.
 */
export class CharacterController implements System {

	readonly name: string = 'character';
	/** Before physics (100) so the motor moves in the same tick. */
	priority = - 10;
	enabled = true;
	readonly events = new EventBus<CharacterEvents>();
	input: MovementInput;
	motor: CharacterMotor;
	yaw: () => number;
	walkSpeed: number;
	runSpeed: number;
	crouchSpeed: number;
	jumpSpeed: number;
	groundAcceleration: number;
	airAcceleration: number;
	jumpBuffer: number;
	strideLength: number;
	alwaysRun: boolean;
	crouchToggle: boolean;

	/** Current horizontal velocity. */
	readonly horizontalVelocity = new Vector3();
	state: MoveState = 'idle';
	/** Normalized horizontal speed: 0 idle, ~0.5 walk, 1 run. Handy for blend trees. */
	speedRatio = 0;
	/** Last non-zero movement direction (world, XZ). */
	readonly moveDirection = new Vector3( 0, 0, - 1 );
	sprinting = false;
	crouching = false;

	private jumpTimer = 0;
	private wantCrouch = false;
	private strideAccum = 0;
	private wasGrounded = true;
	private lastVy = 0;

	constructor( options: CharacterControllerOptions ) {

		this.input = options.input;
		this.motor = options.motor;
		this.yaw = options.yaw;
		this.walkSpeed = options.walkSpeed ?? 4;
		this.runSpeed = options.runSpeed ?? 7;
		this.crouchSpeed = options.crouchSpeed ?? 2;
		this.jumpSpeed = options.jumpSpeed ?? 7.5;
		this.groundAcceleration = options.groundAcceleration ?? 40;
		this.airAcceleration = options.airAcceleration ?? 10;
		this.jumpBuffer = options.jumpBuffer ?? 0.15;
		this.strideLength = options.strideLength ?? 1.6;
		this.alwaysRun = options.alwaysRun ?? false;
		this.crouchToggle = options.crouchToggle ?? false;

	}

	/** Reads edge-triggered input once per frame (never lost on frames without a fixed step). */
	update( dt: number, _alpha?: number ): void {

		this.jumpTimer = Math.max( 0, this.jumpTimer - dt );
		if ( this.input.wasPressed( 'jump' ) ) this.jumpTimer = this.jumpBuffer;
		if ( this.crouchToggle ) {

			if ( this.input.wasPressed( 'crouch' ) ) this.wantCrouch = ! this.wantCrouch;

		} else this.wantCrouch = this.input.isDown( 'crouch' );

		const sprintHeld = this.input.isDown( 'sprint' );
		this.sprinting = this.alwaysRun ? ! sprintHeld : sprintHeld;

	}

	fixedUpdate( dt: number ): void {

		const motor = this.motor;

		if ( motor.setCrouched && this.wantCrouch !== this.crouching ) {

			if ( motor.setCrouched( this.wantCrouch ) ) this.crouching = this.wantCrouch;

		} else if ( ! motor.setCrouched ) this.crouching = this.wantCrouch;

		const move = this.input.getMove();
		wishDirection( move, this.yaw(), _wish );
		const speed = this.crouching ? this.crouchSpeed : this.sprinting ? this.runSpeed : this.walkSpeed;
		_target.copy( _wish ).multiplyScalar( speed );
		accelerate( this.horizontalVelocity, _target, motor.grounded ? this.groundAcceleration : this.airAcceleration, dt );

		const wantsJump = this.jumpTimer > 0 && ! this.crouching;
		const jumped = motor.move( this.horizontalVelocity, wantsJump ? this.jumpSpeed : 0, dt );
		if ( jumped ) {

			this.jumpTimer = 0;
			this.events.emit( 'jump' );

		}

		const grounded = motor.grounded;
		if ( grounded && ! this.wasGrounded ) this.events.emit( 'land', { fallSpeed: - this.lastVy } );
		this.wasGrounded = grounded;
		this.lastVy = motor.velocity.y;

		const hSpeed = Math.hypot( this.horizontalVelocity.x, this.horizontalVelocity.z );
		if ( hSpeed > 0.1 ) this.moveDirection.set( this.horizontalVelocity.x, 0, this.horizontalVelocity.z ).normalize();
		this.speedRatio = Math.min( 1, hSpeed / this.runSpeed );

		if ( grounded && hSpeed > 0.5 ) {

			this.strideAccum += hSpeed * dt;
			const stride = this.strideLength * ( this.sprinting ? 1.35 : 1 );
			if ( this.strideAccum >= stride ) {

				this.strideAccum -= stride;
				this.events.emit( 'footstep', { running: this.sprinting } );

			}

		}

		let next: MoveState;
		if ( ! grounded ) next = motor.velocity.y > 0 ? 'jump' : 'fall';
		else if ( this.crouching ) next = 'crouch';
		else if ( hSpeed < 0.3 ) next = 'idle';
		else next = hSpeed > ( this.walkSpeed + this.runSpeed ) / 2 ? 'run' : 'walk';
		if ( next !== this.state ) {

			const from = this.state;
			this.state = next;
			this.events.emit( 'state', { from, to: next } );

		}

	}

}

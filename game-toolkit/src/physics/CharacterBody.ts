import { Quaternion, Vector3 } from 'three';
import type { KinematicCharacterController, Collider, RigidBody } from '@dimforge/rapier3d-compat';
import type { PhysicsWorld, PhysicsEntry } from './PhysicsWorld.ts';

export interface CharacterBodyOptions {
	/** Feet position. */
	position?: Vector3;
	radius?: number;
	/** Total standing height (feet to top of head). */
	height?: number;
	/** Height while crouched. */
	crouchHeight?: number;
	/** Max step height climbed automatically. Default 0.35. */
	stepHeight?: number;
	/** Max climbable slope in degrees. Default 50. */
	maxSlope?: number;
	/** Distance used to stick to the ground on slopes/stairs going down. Default 0.3. */
	snapDistance?: number;
	/** Gap kept between the capsule and the world. Default 0.02. */
	skin?: number;
	/** Push dynamic bodies when walking into them. Default true. */
	pushBodies?: boolean;
	collisionGroups?: number;
	/** Multiplier on world gravity. Default 1.8 for snappier game-like jumps. */
	gravityScale?: number;
	userData?: unknown;
}

const _desired = new Vector3();

/**
 * Kinematic capsule character driven by Rapier's KinematicCharacterController:
 * slopes, auto-step, snap-to-ground, gravity, jumping and crouching.
 *
 * Implements the `CharacterMotor` interface used by the movement controllers. Call `move()`
 * from `fixedUpdate`; read `position` (interpolated feet position) when rendering.
 */
export class CharacterBody {

	readonly physics: PhysicsWorld;
	readonly controller: KinematicCharacterController;
	readonly body: RigidBody;
	collider: Collider;
	readonly entry: PhysicsEntry;
	readonly radius: number;
	readonly standHeight: number;
	readonly crouchHeight: number;
	gravityScale: number;

	/** Current velocity (m/s). Horizontal part is whatever was requested; vertical integrates gravity. */
	readonly velocity = new Vector3();
	grounded = false;
	crouched = false;
	/** Seconds since last grounded (for coyote time). */
	airTime = 0;

	private prev = new Vector3();
	private curr = new Vector3();
	private renderPos = new Vector3();
	private height: number;
	private collisionGroups?: number;

	constructor( physics: PhysicsWorld, options: CharacterBodyOptions = {} ) {

		const R = physics.R;
		this.physics = physics;
		this.radius = options.radius ?? 0.35;
		this.standHeight = this.height = options.height ?? 1.8;
		this.crouchHeight = options.crouchHeight ?? 1.1;
		this.gravityScale = options.gravityScale ?? 1.8;
		this.collisionGroups = options.collisionGroups;

		const feet = options.position ?? new Vector3();
		this.curr.copy( feet );
		this.prev.copy( feet );
		this.renderPos.copy( feet );

		this.controller = physics.world.createCharacterController( options.skin ?? 0.02 );
		this.controller.setUp( { x: 0, y: 1, z: 0 } );
		this.controller.setMaxSlopeClimbAngle( ( ( options.maxSlope ?? 50 ) * Math.PI ) / 180 );
		this.controller.setMinSlopeSlideAngle( ( ( options.maxSlope ?? 50 ) * Math.PI ) / 180 );
		this.controller.enableAutostep( options.stepHeight ?? 0.35, this.radius * 0.5, false );
		this.controller.enableSnapToGround( options.snapDistance ?? 0.3 );
		this.controller.setApplyImpulsesToDynamicBodies( options.pushBodies ?? true );
		this.controller.setSlideEnabled( true );

		this.body = physics.world.createRigidBody(
			R.RigidBodyDesc.kinematicPositionBased().setTranslation( feet.x, feet.y + this.height / 2, feet.z )
		);
		this.collider = this.createCollider();
		this.entry = { body: this.body, collider: this.collider, object: null, userData: options.userData, prevPos: feet.clone(), prevRot: new Quaternion() };
		physics.registerCollider( this.collider, this.entry );

	}

	private createCollider(): Collider {

		const R = this.physics.R;
		const halfHeight = Math.max( 0.01, this.height / 2 - this.radius );
		const desc = R.ColliderDesc.capsule( halfHeight, this.radius );
		if ( this.collisionGroups !== undefined ) desc.setCollisionGroups( this.collisionGroups );
		return this.physics.world.createCollider( desc, this.body );

	}

	/** Interpolated feet position for rendering. */
	get position(): Vector3 {

		return this.renderPos.lerpVectors( this.prev, this.curr, this.physics.alpha );

	}

	/** Feet position at the last physics tick (not interpolated). */
	get simulatedPosition(): Vector3 {

		return this.curr;

	}

	get currentHeight(): number {

		return this.height;

	}

	/**
	 * Advance one fixed step.
	 * @param horizontalVelocity desired XZ velocity in m/s (y ignored)
	 * @param jumpSpeed upward speed to apply this step (0 = no jump). Only applied when grounded or within coyote time.
	 */
	move( horizontalVelocity: Vector3, jumpSpeed: number, dt: number ): boolean {

		const gravity = this.physics.world.gravity.y * this.gravityScale;
		let jumped = false;

		if ( jumpSpeed > 0 && ( this.grounded || this.airTime < 0.12 ) && this.velocity.y <= 0.01 ) {

			this.velocity.y = jumpSpeed;
			this.grounded = false;
			this.airTime = 1;
			jumped = true;

		}

		if ( this.grounded && this.velocity.y < 0 ) this.velocity.y = - 1; // keep pressed into slopes
		else this.velocity.y += gravity * dt;
		this.velocity.y = Math.max( this.velocity.y, - 50 );
		this.velocity.x = horizontalVelocity.x;
		this.velocity.z = horizontalVelocity.z;

		_desired.copy( this.velocity ).multiplyScalar( dt );
		this.controller.computeColliderMovement( this.collider, _desired, this.physics.R.QueryFilterFlags.EXCLUDE_SENSORS, this.collisionGroups );
		const m = this.controller.computedMovement();
		const wasGrounded = this.grounded;
		this.grounded = this.controller.computedGrounded();

		// Hitting a ceiling stops upward motion.
		if ( this.velocity.y > 0 && m.y < _desired.y * 0.5 ) this.velocity.y = 0;
		if ( this.grounded && this.velocity.y < 0 ) this.velocity.y = 0;
		this.airTime = this.grounded ? 0 : this.airTime + dt;
		if ( ! wasGrounded && this.grounded ) this.velocity.y = 0;

		const t = this.body.translation();
		this.prev.copy( this.curr );
		const nx = t.x + m.x, ny = t.y + m.y, nz = t.z + m.z;
		this.body.setNextKinematicTranslation( { x: nx, y: ny, z: nz } );
		this.curr.set( nx, ny - this.height / 2, nz );
		return jumped;

	}

	/** Change between standing and crouched height. Returns false if there is no headroom to stand. */
	setCrouched( crouched: boolean ): boolean {

		if ( crouched === this.crouched ) return true;
		const target = crouched ? this.crouchHeight : this.standHeight;
		if ( ! crouched ) {

			// Check headroom with a ray from the head upward.
			const head = this.curr.clone().setY( this.curr.y + this.height - 0.05 );
			const hit = this.physics.raycast( head, new Vector3( 0, 1, 0 ), this.standHeight - this.height + 0.05, { exclude: this.collider } );
			if ( hit ) return false;

		}

		this.physics.world.removeCollider( this.collider, false );
		this.height = target;
		this.crouched = crouched;
		const feet = this.curr;
		this.body.setTranslation( { x: feet.x, y: feet.y + this.height / 2, z: feet.z }, true );
		this.collider = this.createCollider();
		this.entry.collider = this.collider;
		this.physics.registerCollider( this.collider, this.entry );
		return true;

	}

	teleport( feet: Vector3 ): void {

		this.body.setTranslation( { x: feet.x, y: feet.y + this.height / 2, z: feet.z }, true );
		this.curr.copy( feet );
		this.prev.copy( feet );
		this.velocity.set( 0, 0, 0 );

	}

	dispose(): void {

		this.physics.world.removeCharacterController( this.controller );
		this.physics.world.removeRigidBody( this.body );

	}

}

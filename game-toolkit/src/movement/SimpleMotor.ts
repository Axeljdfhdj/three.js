import { Vector3 } from 'three';
import type { CharacterMotor } from './types.ts';

export interface SimpleMotorOptions {
	position?: Vector3;
	/** Ground height under (x, z). Default: flat ground at y = 0. */
	groundHeight?: ( x: number, z: number ) => number;
	gravity?: number;
	/** Optional XZ bounds clamp. */
	bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/**
 * Physics-free character motor that follows a height function (terrain) with gravity and
 * jumping. Use for games that do not load Rapier, or for NPC dummies.
 */
export class SimpleMotor implements CharacterMotor {

	readonly velocity = new Vector3();
	grounded = true;
	groundHeight: ( x: number, z: number ) => number;
	gravity: number;
	bounds?: SimpleMotorOptions[ 'bounds' ];
	private prev = new Vector3();
	private curr = new Vector3();
	private render = new Vector3();
	/** Set by the caller each frame for interpolation (e.g. loop alpha). */
	alpha = 1;

	constructor( options: SimpleMotorOptions = {} ) {

		this.groundHeight = options.groundHeight ?? ( () => 0 );
		this.gravity = options.gravity ?? - 20;
		this.bounds = options.bounds;
		if ( options.position ) this.teleport( options.position );

	}

	get position(): Vector3 {

		return this.render.lerpVectors( this.prev, this.curr, this.alpha );

	}

	move( horizontalVelocity: Vector3, jumpSpeed: number, dt: number ): boolean {

		let jumped = false;
		if ( jumpSpeed > 0 && this.grounded ) {

			this.velocity.y = jumpSpeed;
			this.grounded = false;
			jumped = true;

		}

		this.velocity.x = horizontalVelocity.x;
		this.velocity.z = horizontalVelocity.z;
		if ( ! this.grounded ) this.velocity.y += this.gravity * dt;

		this.prev.copy( this.curr );
		this.curr.addScaledVector( this.velocity, dt );
		if ( this.bounds ) {

			this.curr.x = Math.min( this.bounds.maxX, Math.max( this.bounds.minX, this.curr.x ) );
			this.curr.z = Math.min( this.bounds.maxZ, Math.max( this.bounds.minZ, this.curr.z ) );

		}

		const ground = this.groundHeight( this.curr.x, this.curr.z );
		if ( this.curr.y <= ground || ( this.grounded && this.curr.y - ground < 0.3 ) ) {

			this.curr.y = ground;
			this.velocity.y = 0;
			this.grounded = true;

		} else this.grounded = false;

		return jumped;

	}

	teleport( feet: Vector3 ): void {

		this.curr.copy( feet );
		this.prev.copy( feet );
		this.velocity.set( 0, 0, 0 );

	}

}

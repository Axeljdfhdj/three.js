import type { Vector3 } from 'three';

/**
 * Anything that can move a character body. `CharacterBody` (physics module) and
 * `SimpleMotor` (no physics) both implement it.
 */
export interface CharacterMotor {
	/** Interpolated feet position for rendering. */
	readonly position: Vector3;
	readonly velocity: Vector3;
	readonly grounded: boolean;
	/** Advance one fixed step; returns true if a jump started. */
	move( horizontalVelocity: Vector3, jumpSpeed: number, dt: number ): boolean;
	setCrouched?( crouched: boolean ): boolean;
	teleport( feet: Vector3 ): void;
}

/** Subset of InputManager used by controllers (makes them easy to drive from AI or tests). */
export interface MovementInput {
	getMove(): { x: number; y: number };
	isDown( action: string ): boolean;
	wasPressed( action: string ): boolean;
}

export type MoveState = 'idle' | 'walk' | 'run' | 'crouch' | 'jump' | 'fall';

import { describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { CharacterController, SimpleMotor, jumpSpeedForHeight, type MovementInput } from '@gtk/movement';

/** Scriptable input stub (controllers only depend on the MovementInput interface). */
class FakeInput implements MovementInput {

	move = { x: 0, y: 0 };
	down = new Set<string>();
	pressed = new Set<string>();
	getMove() { return this.move; }
	isDown( a: string ) { return this.down.has( a ); }
	wasPressed( a: string ) { return this.pressed.has( a ); }

}

function run( ctrl: CharacterController, input: FakeInput, seconds: number, dt = 1 / 60 ) {

	for ( let t = 0; t < seconds; t += dt ) {

		ctrl.update( dt );
		ctrl.fixedUpdate( dt );
		input.pressed.clear();

	}

}

describe( 'CharacterController + SimpleMotor', () => {

	it( 'walks camera-relative: yaw 0 + forward input moves toward -Z', () => {

		const input = new FakeInput();
		const motor = new SimpleMotor();
		const ctrl = new CharacterController( { input, motor, yaw: () => 0, walkSpeed: 4, runSpeed: 8 } );
		input.move = { x: 0, y: 1 };
		run( ctrl, input, 1 );
		expect( motor.position.z ).toBeLessThan( - 2.5 );
		expect( Math.abs( motor.position.x ) ).toBeLessThan( 1e-6 );
		expect( ctrl.state ).toBe( 'walk' );
		expect( ctrl.horizontalVelocity.length() ).toBeCloseTo( 4, 0 );

	} );

	it( 'yaw 90° turns forward into -X; sprint reaches run speed', () => {

		const input = new FakeInput();
		const motor = new SimpleMotor();
		const ctrl = new CharacterController( { input, motor, yaw: () => Math.PI / 2, walkSpeed: 4, runSpeed: 8 } );
		input.move = { x: 0, y: 1 };
		input.down.add( 'sprint' );
		run( ctrl, input, 1.5 );
		expect( motor.position.x ).toBeLessThan( - 6 );
		expect( ctrl.state ).toBe( 'run' );
		expect( ctrl.speedRatio ).toBeGreaterThan( 0.9 );

	} );

	it( 'jumps, emits jump + land, follows ground height function', () => {

		const input = new FakeInput();
		const motor = new SimpleMotor( { groundHeight: ( x ) => x * 0.1, position: new Vector3( 0, 0, 0 ) } );
		const ctrl = new CharacterController( { input, motor, yaw: () => 0, jumpSpeed: 7 } );
		const onJump = vi.fn(), onLand = vi.fn();
		ctrl.events.on( 'jump', onJump );
		ctrl.events.on( 'land', onLand );
		run( ctrl, input, 0.1 );
		input.pressed.add( 'jump' );
		let maxY = 0;
		for ( let i = 0; i < 120; i ++ ) {

			run( ctrl, input, 1 / 60 );
			maxY = Math.max( maxY, motor.position.y );

		}

		expect( onJump ).toHaveBeenCalledTimes( 1 );
		expect( onLand ).toHaveBeenCalledTimes( 1 );
		// v^2 / 2g with g = 20 -> ~1.2 m
		expect( maxY ).toBeGreaterThan( 1.0 );
		expect( maxY ).toBeLessThan( 1.4 );
		expect( motor.grounded ).toBe( true );
		motor.teleport( new Vector3( 10, 5, 0 ) );
		run( ctrl, input, 2 );
		expect( motor.position.y ).toBeCloseTo( 1, 1 );

	} );

	it( 'emits footsteps while walking and jumpSpeedForHeight is consistent', () => {

		const input = new FakeInput();
		const ctrl = new CharacterController( { input, motor: new SimpleMotor(), yaw: () => 0 } );
		const steps = vi.fn();
		ctrl.events.on( 'footstep', steps );
		input.move = { x: 1, y: 0 };
		run( ctrl, input, 3 );
		expect( steps.mock.calls.length ).toBeGreaterThan( 3 );
		expect( jumpSpeedForHeight( 1.25, 20 ) ).toBeCloseTo( Math.sqrt( 2 * 20 * 1.25 ) );

	} );

} );

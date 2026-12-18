import { describe, expect, it } from 'vitest';
import { InputManager, applyRadialDeadzone, bindingLabel } from '@gtk/input';

describe( 'InputManager (headless)', () => {

	it( 'maps keys to actions with pressed/released edges', () => {

		const input = new InputManager();
		input.setKey( 'Space', true );
		input.update();
		expect( input.isDown( 'jump' ) ).toBe( true );
		expect( input.wasPressed( 'jump' ) ).toBe( true );
		input.endFrame(); input.update();
		expect( input.wasPressed( 'jump' ) ).toBe( false );
		expect( input.isDown( 'jump' ) ).toBe( true );
		input.setKey( 'Space', false );
		input.endFrame(); input.update();
		expect( input.wasReleased( 'jump' ) ).toBe( true );

	} );

	it( 'a tap shorter than one frame still registers for exactly one frame', () => {

		const input = new InputManager();
		input.setKey( 'Space', true );
		input.setKey( 'Space', false ); // down + up before the next update (low frame rate)
		input.update();
		expect( input.wasPressed( 'jump' ) ).toBe( true );
		input.endFrame(); input.update();
		expect( input.isDown( 'jump' ) ).toBe( false );
		expect( input.wasReleased( 'jump' ) ).toBe( true );
		input.setVirtualButton( 'interact', true );
		input.setVirtualButton( 'interact', false );
		input.endFrame(); input.update();
		expect( input.wasPressed( 'interact' ) ).toBe( true );

	} );

	it( 'produces a normalized move vector (W = forward = +y)', () => {

		const input = new InputManager();
		input.setKey( 'KeyW', true );
		input.setKey( 'KeyD', true );
		input.update();
		const m = input.getMove();
		expect( m.y ).toBeGreaterThan( 0 );
		expect( m.x ).toBeGreaterThan( 0 );
		expect( Math.hypot( m.x, m.y ) ).toBeCloseTo( 1, 5 );

	} );

	it( 'virtual (touch) axes and buttons', () => {

		const input = new InputManager();
		input.setVirtualAxis( 'moveY', 0.5 );
		input.setVirtualButton( 'jump', true );
		input.update();
		expect( input.getMove().y ).toBeCloseTo( 0.5 );
		expect( input.wasPressed( 'jump' ) ).toBe( true );

	} );

	it( 'mouse look deltas reset each frame; mouse right = negative yaw', () => {

		const input = new InputManager();
		input.addMouseDelta( 100, 0 );
		input.update();
		expect( input.getLook().yaw ).toBeLessThan( 0 );
		input.endFrame(); input.update();
		expect( input.getLook().yaw ).toBeCloseTo( 0 );

	} );

	it( 'disabled input only reports UI actions; rebind works', () => {

		const input = new InputManager();
		input.enabled = false;
		input.setKey( 'Space', true );
		input.setKey( 'Escape', true );
		input.update();
		expect( input.isDown( 'jump' ) ).toBe( false );
		expect( input.isDown( 'pause' ) ).toBe( true );
		input.enabled = true;
		input.setKey( 'Space', false );
		input.endFrame(); input.update();
		input.rebind( 'jump', [ 'Key:KeyJ' ] );
		input.setKey( 'KeyJ', true );
		input.endFrame(); input.update();
		expect( input.wasPressed( 'jump' ) ).toBe( true );
		expect( input.labelFor( 'jump' ) ).toContain( 'J' );

	} );

	it( 'deadzone and labels', () => {

		expect( applyRadialDeadzone( 0.05, 0.05, 0.15 ) ).toEqual( [ 0, 0 ] );
		const r = applyRadialDeadzone( 1, 0, 0.15 );
		expect( r[ 0 ] ).toBeCloseTo( 1 );
		expect( bindingLabel( 'Key:Space' ) ).toBe( 'Space' );

	} );

} );

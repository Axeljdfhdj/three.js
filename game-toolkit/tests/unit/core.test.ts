import { describe, expect, it, vi } from 'vitest';
import { EventBus, GameLoop, clamp, damp, dampAngle, lerpAngle, remap, smoothstep, wrapAngle } from '@gtk/core';

describe( 'EventBus', () => {

	it( 'emits, once, off and clear', () => {

		const bus = new EventBus<{ hit: number; done: void }>();
		const a = vi.fn(), b = vi.fn();
		const off = bus.on( 'hit', a );
		bus.once( 'hit', b );
		bus.emit( 'hit', 3 );
		bus.emit( 'hit', 4 );
		expect( a ).toHaveBeenCalledTimes( 2 );
		expect( b ).toHaveBeenCalledTimes( 1 );
		expect( b ).toHaveBeenCalledWith( 3 );
		off();
		bus.emit( 'hit', 5 );
		expect( a ).toHaveBeenCalledTimes( 2 );
		bus.on( 'done', a );
		bus.clear();
		bus.emit( 'done' );
		expect( a ).toHaveBeenCalledTimes( 2 );

	} );

} );

describe( 'GameLoop', () => {

	it( 'runs a fixed number of steps per simulated second and interpolates', () => {

		let fixed = 0; let lastAlpha = - 1; let renders = 0;
		const loop = new GameLoop( {
			fixedUpdate: () => fixed ++,
			update: ( _dt, a ) => lastAlpha = a,
			render: () => renders ++
		}, { fixedRate: 60 } );
		for ( let i = 0; i < 144; i ++ ) loop.step( 1 / 144 );
		expect( fixed ).toBeGreaterThanOrEqual( 59 );
		expect( fixed ).toBeLessThanOrEqual( 61 );
		expect( renders ).toBe( 144 );
		expect( lastAlpha ).toBeGreaterThanOrEqual( 0 );
		expect( lastAlpha ).toBeLessThan( 1 );

	} );

	it( 'clamps huge frame deltas, honours pause and timeScale', () => {

		let fixed = 0;
		const loop = new GameLoop( { fixedUpdate: () => fixed ++ }, { fixedRate: 60, maxSubSteps: 5, maxFrameDelta: 0.1 } );
		loop.step( 10 ); // tab was hidden
		expect( fixed ).toBeLessThanOrEqual( 6 );
		fixed = 0;
		loop.paused = true;
		loop.step( 0.05 );
		expect( fixed ).toBe( 0 );
		loop.paused = false;
		loop.timeScale = 0.5;
		const before = loop.elapsed;
		for ( let i = 0; i < 60; i ++ ) loop.step( 1 / 60 );
		expect( loop.elapsed - before ).toBeCloseTo( 0.5, 1 );

	} );

} );

describe( 'math', () => {

	it( 'angles and easing helpers', () => {

		expect( wrapAngle( 2.5 * Math.PI ) ).toBeCloseTo( 0.5 * Math.PI, 5 );
		expect( wrapAngle( - 2.5 * Math.PI ) ).toBeCloseTo( - 0.5 * Math.PI, 5 );
		// shortest arc across the -PI/PI seam
		expect( Math.abs( lerpAngle( 3, - 3, 0.5 ) ) ).toBeGreaterThan( 3 );
		expect( dampAngle( 0, 1, 1000, 1 ) ).toBeCloseTo( 1, 3 );
		expect( damp( 0, 10, 5, 0 ) ).toBe( 0 );
		// frame-rate independence: two half steps == one full step
		const one = damp( 0, 10, 4, 0.1 );
		const two = damp( damp( 0, 10, 4, 0.05 ), 10, 4, 0.05 );
		expect( two ).toBeCloseTo( one, 6 );
		expect( remap( 5, 0, 10, 100, 200 ) ).toBe( 150 );
		expect( smoothstep( 0, 1, 0.5 ) ).toBeCloseTo( 0.5 );
		expect( clamp( 5, 0, 2 ) ).toBe( 2 );

	} );

} );

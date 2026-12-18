/**
 * Handling tests for every car on a flat test pad (Node + Rapier, no rendering).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { PhysicsWorld } from '@gtk/physics';
import { Vehicle, WORLD_GROUPS } from '../vehicles/Vehicle.ts';
import { CARS, carById } from '../vehicles/specs.ts';

const DT = 1 / 60;
let physics: PhysicsWorld;

function step( cars: Vehicle[], seconds: number, each?: ( t: number ) => void ) {

	const n = Math.round( seconds / DT );
	for ( let i = 0; i < n; i ++ ) {

		each?.( i * DT );
		for ( const c of cars ) c.fixedUpdate( DT );
		physics.fixedUpdate();

	}

	physics.update( DT, 1 );

}

function spawn( id: string, x = 0 ) {

	const v = new Vehicle( physics, carById( id ), new Vector3( x, 0.6, 0 ), 0 );
	step( [ v ], 1 ); // settle on the suspension
	return v;

}

const pos = ( v: Vehicle ) => v.entry.body.translation();

beforeAll( async () => {

	physics = await PhysicsWorld.create();
	physics.world.timestep = DT;
	const ground = physics.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 3000, 0.5, 3000 ] }, position: new Vector3( 0, - 0.5, 0 ), friction: 1 } );
	ground.collider.setCollisionGroups( WORLD_GROUPS );

} );

describe( 'Vehicle physics', () => {

	it( 'rests on its suspension with all wheels in contact', () => {

		const v = spawn( 'kestrel', - 500 );
		expect( v.wheelContact.every( Boolean ) ).toBe( true );
		const y = pos( v ).y;
		expect( y ).toBeGreaterThan( 0.15 );
		expect( y ).toBeLessThan( 0.8 );
		v.dispose();

	} );

	for ( const spec of CARS ) {

		it( `${spec.name}: accelerates forward, shifts, reaches a sane top speed, brakes`, () => {

			const v = spawn( spec.id, CARS.indexOf( spec ) * 40 );
			const z0 = pos( v ).z;
			v.controls.throttle = 1;
			let t100 = Infinity, maxGear = 1;
			step( [ v ], 25, ( t ) => {

				if ( v.kmh >= 100 && t100 === Infinity ) t100 = t;
				maxGear = Math.max( maxGear, v.gear );

			} );
			const top = v.kmh;
			const dz = pos( v ).z - z0;
			console.log( `${spec.id}: 0-100 ${t100.toFixed( 2 )} s, 25 s speed ${top.toFixed( 0 )} km/h, gear ${maxGear}, rpm ${v.rpm.toFixed( 0 )}, drift=${v.drifting}` );
			expect( dz ).toBeGreaterThan( 300 ); // drove forward (+Z)
			expect( Math.abs( pos( v ).x - CARS.indexOf( spec ) * 40 ) ).toBeLessThan( 6 ); // straight
			expect( t100 ).toBeLessThan( 12 );
			expect( top ).toBeGreaterThan( 150 );
			expect( top ).toBeLessThan( 420 );
			expect( maxGear ).toBeGreaterThanOrEqual( 4 );
			// braking from speed
			v.controls.throttle = 0;
			v.controls.brake = 1;
			const zb = pos( v ).z;
			let tStop = Infinity, dStop = 0;
			step( [ v ], 12, ( t ) => {

				if ( v.kmh < 2 && tStop === Infinity ) {

					tStop = t;
					dStop = pos( v ).z - zb;

				}

			} );
			console.log( `${spec.id}: stop from ${top.toFixed( 0 )} in ${dStop.toFixed( 0 )} m / ${tStop.toFixed( 1 )} s` );
			expect( dStop / ( top / 3.6 ) ** 2 ).toBeGreaterThan( 0.03 ); // decel below ~12.5 m/s²
			expect( tStop ).toBeLessThan( 9 );
			v.dispose();

		} );

	}

	it( 'steering right turns right; reverse drives backwards', () => {

		const v = spawn( 'kestrel', 400 );
		v.controls.throttle = 0.6;
		step( [ v ], 3 );
		const h0 = v.heading;
		v.controls.steer = 1;
		step( [ v ], 1.5 );
		const turned = v.heading - h0; // heading = atan2(fx, fz); turning right from +Z goes towards -X
		console.log( 'heading change steering right', turned.toFixed( 2 ) );
		expect( turned ).toBeLessThan( - 0.3 );
		v.controls.throttle = 0;
		v.controls.steer = 0;
		v.controls.brake = 1;
		step( [ v ], 5 );
		const p = pos( v );
		const f = v.forward();
		step( [ v ], 3 );
		const back = ( pos( v ).x - p.x ) * f.x + ( pos( v ).z - p.z ) * f.z;
		console.log( 'reverse distance', back.toFixed( 2 ), 'gear', v.gear );
		expect( v.gear ).toBe( - 1 );
		expect( back ).toBeLessThan( - 3 );
		v.dispose();

	} );

	it( 'handbrake at speed starts a drift (large slip angle) without rolling over', () => {

		const v = spawn( 'raijin', 800 );
		v.controls.throttle = 1;
		step( [ v ], 5 );
		const speed = v.kmh;
		let maxSlip = 0, drifted = false;
		v.controls.steer = 1;
		v.controls.handbrake = true;
		step( [ v ], 0.6, () => {

			maxSlip = Math.max( maxSlip, Math.abs( v.slipAngle ) );
			drifted ||= v.drifting;

		} );
		v.controls.handbrake = false;
		v.controls.steer = - 0.4; // counter-steer with throttle
		step( [ v ], 1.5, () => {

			maxSlip = Math.max( maxSlip, Math.abs( v.slipAngle ) );
			drifted ||= v.drifting;

		} );
		console.log( `drift from ${speed.toFixed( 0 )} km/h: max slip ${( maxSlip * 57.3 ).toFixed( 0 )}°, flipped=${v.flipped}` );
		expect( drifted ).toBe( true );
		expect( maxSlip * 57.3 ).toBeGreaterThan( 15 );
		expect( v.flipped ).toBe( false );
		v.dispose();

	} );

	it( 'hard cornering at speed does not flip any car', () => {

		for ( const spec of CARS ) {

			const v = spawn( spec.id, 1200 + CARS.indexOf( spec ) * 60 );
			v.controls.throttle = 1;
			step( [ v ], 6 );
			v.controls.steer = 1;
			step( [ v ], 3 );
			v.controls.steer = - 1;
			step( [ v ], 2 );
			expect( v.flipped, spec.id ).toBe( false );
			v.dispose();

		}

	} );

	it( 'nitro increases acceleration and drains the tank', () => {

		const a = spawn( 'kestrel', 1700 ), b = spawn( 'kestrel', 1730 );
		a.controls.throttle = b.controls.throttle = 1;
		b.controls.nitro = true;
		step( [ a, b ], 4 );
		console.log( `nitro: ${a.kmh.toFixed( 0 )} vs ${b.kmh.toFixed( 0 )} km/h, tank ${b.nitro.toFixed( 2 )}` );
		expect( b.kmh ).toBeGreaterThan( a.kmh + 8 );
		expect( b.nitro ).toBeLessThan( 0.1 );
		a.dispose();
		b.dispose();

	} );

	it( 'hitting a wall reports an impact and adds damage', () => {

		const wall = physics.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 4, 2, 0.5 ] }, position: new Vector3( 2000, 1, 40 ) } );
		wall.collider.setCollisionGroups( WORLD_GROUPS );
		const v = spawn( 'kestrel', 2000 );
		let impact = 0;
		v.events.on( 'impact', ( e ) => impact = Math.max( impact, e.strength ) );
		v.controls.throttle = 1;
		step( [ v ], 6 );
		console.log( `impact ${impact.toFixed( 1 )} m/s, damage ${v.damage.toFixed( 2 )}` );
		expect( impact ).toBeGreaterThan( 5 );
		expect( v.damage ).toBeGreaterThan( 0.05 );
		v.dispose();

	} );

} );

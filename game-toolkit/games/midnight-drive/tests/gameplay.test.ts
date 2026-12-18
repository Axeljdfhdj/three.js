/**
 * Economy (career, upgrades, records, save round trip) and drift scoring on a real vehicle.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { PhysicsWorld } from '@gtk/physics';
import { MemoryBackend, SaveManager } from '@gtk/save';
import { Vehicle, WORLD_GROUPS } from '../vehicles/Vehicle.ts';
import { carById } from '../vehicles/specs.ts';
import { Career, STARTING_MONEY } from '../game/profile.ts';
import { DriftScorer } from '../game/modes.ts';
import type { DriveCar } from '../game/car.ts';

const DT = 1 / 60;
let physics: PhysicsWorld;

function step( cars: Vehicle[], seconds: number, each?: () => void ) {

	for ( let i = 0, n = Math.round( seconds / DT ); i < n; i ++ ) {

		for ( const c of cars ) c.fixedUpdate( DT );
		physics.fixedUpdate();
		each?.();

	}

}

beforeAll( async () => {

	physics = await PhysicsWorld.create();
	physics.world.timestep = DT;
	const ground = physics.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 3000, 0.5, 3000 ] }, position: new Vector3( 0, - 0.5, 0 ), friction: 1 } );
	ground.collider.setCollisionGroups( WORLD_GROUPS );

} );

describe( 'Career economy', () => {

	it( 'starts with the hatch and starting cash; buying needs funds', () => {

		const c = new Career();
		expect( c.money ).toBe( STARTING_MONEY );
		expect( c.owns( 'kestrel' ) ).toBe( true );
		expect( c.select( 'atlas' ) ).toBe( false );
		expect( c.buyCar( 'atlas' ) ).toBe( 'funds' );
		c.earn( 10000, 'test' );
		expect( c.buyCar( 'atlas' ) ).toBe( 'ok' );
		expect( c.buyCar( 'atlas' ) ).toBe( 'owned' );
		expect( c.money ).toBe( STARTING_MONEY + 10000 - carById( 'atlas' ).price );
		expect( c.select( 'atlas' ) ).toBe( true );
		expect( c.data.selected ).toBe( 'atlas' );

	} );

	it( 'upgrades go up to level 3 and get more expensive', () => {

		const c = new Career();
		c.earn( 200000, 'test' );
		const prices: number[] = [];
		for ( let i = 0; i < 3; i ++ ) {

			prices.push( c.upgradePrice( 'kestrel', 'engine' )! );
			expect( c.buyUpgrade( 'kestrel', 'engine' ) ).toBe( 'ok' );

		}

		expect( prices[ 1 ] ).toBeGreaterThan( prices[ 0 ] );
		expect( prices[ 2 ] ).toBeGreaterThan( prices[ 1 ] );
		expect( c.buyUpgrade( 'kestrel', 'engine' ) ).toBe( 'max' );
		expect( c.upgrades( 'kestrel' ).engine ).toBe( 3 );

	} );

	it( 'records keep the best value and save/load round-trips', async () => {

		const c = new Career();
		expect( c.submit( 'trial-avenue', 70, true, 1 ) ).toBe( true );
		expect( c.submit( 'trial-avenue', 75, true, 0 ) ).toBe( false );
		expect( c.submit( 'trial-avenue', 58, true, 2 ) ).toBe( true );
		expect( c.record( 'trial-avenue' )!.best ).toBe( 58 );
		c.earn( 1234, 'x' );
		c.setDamage( 'kestrel', 0.4 );
		expect( c.repairCost( 'kestrel' ) ).toBeGreaterThan( 0 );

		const saves = new SaveManager( { gameId: 'md-test', version: 1, backend: new MemoryBackend() } );
		saves.register( 'career', c );
		await saves.save( 'career' );
		const c2 = new Career();
		const saves2 = new SaveManager( { gameId: 'md-test', version: 1, backend: ( saves as unknown as { backend: MemoryBackend } ).backend } );
		saves2.register( 'career', c2 );
		await saves2.load( 'career' );
		expect( c2.money ).toBe( c.money );
		expect( c2.record( 'trial-avenue' )!.best ).toBe( 58 );
		expect( c2.damage( 'kestrel' ) ).toBeCloseTo( 0.4 );

	} );

	it( 'engine upgrades make the car measurably quicker', () => {

		const time100 = ( lvl: number, x: number ) => {

			const v = new Vehicle( physics, carById( 'vandal' ), new Vector3( x, 0.6, 0 ), 0, { engine: lvl, nitro: 0, tires: lvl, suspension: 0 } );
			step( [ v ], 1 );
			v.controls.throttle = 1;
			let t = 0;
			while ( v.kmh < 100 && t < 20 ) {

				step( [ v ], DT );
				t += DT;

			}

			v.dispose();
			return t;

		};

		const stock = time100( 0, - 900 ), tuned = time100( 3, - 1100 );
		console.log( `vandal 0-100: stock ${stock.toFixed( 2 )} s, stage 3 ${tuned.toFixed( 2 )} s` );
		expect( tuned ).toBeLessThan( stock * 0.95 );

	} );

} );

describe( 'Drift scoring', () => {

	it( 'a handbrake drift builds a chain that is banked when the car straightens', () => {

		const v = new Vehicle( physics, carById( 'raijin' ), new Vector3( 1500, 0.6, 0 ), 0 );
		const car = { vehicle: v, sinceImpact: 99, lastImpact: 0 } as unknown as DriveCar;
		const scorer = new DriftScorer();
		const banked: [ number, boolean ][] = [];
		scorer.onBank = ( p, kept ) => banked.push( [ p, kept ] );
		step( [ v ], 1 );
		v.controls.throttle = 1;
		step( [ v ], 4.5 );
		v.controls.steer = 1;
		v.controls.handbrake = true;
		let peak = 0;
		const tick = () => {

			scorer.update( DT, car );
			peak = Math.max( peak, scorer.chain );

		};

		step( [ v ], 0.5, tick );
		v.controls.handbrake = false;
		v.controls.steer = - 0.5;
		step( [ v ], 1.5, tick );
		v.controls.steer = 0;
		v.controls.throttle = 0.3;
		step( [ v ], 3, tick );
		console.log( `drift chain peak ${Math.round( peak )} pts, banked ${JSON.stringify( banked.map( ( [ p, k ] ) => [ Math.round( p ), k ] ) )}` );
		expect( peak ).toBeGreaterThan( 100 );
		expect( banked.length ).toBe( 1 );
		expect( banked[ 0 ][ 1 ] ).toBe( true );
		expect( scorer.active ).toBe( false );
		v.dispose();

	} );

	it( 'a hard impact during a chain loses it', () => {

		const scorer = new DriftScorer();
		const lost: boolean[] = [];
		scorer.onBank = ( _p, kept ) => lost.push( kept );
		scorer.active = true;
		scorer.chain = 800;
		const fake = { vehicle: { slipAngle: 0, drifting: false, speed: 10, wheelContact: [ true, true, true, true ] }, sinceImpact: 0.01, lastImpact: 12 } as unknown as DriveCar;
		scorer.update( DT, fake );
		expect( lost ).toEqual( [ false ] );
		expect( scorer.chain ).toBe( 0 );

	} );

} );

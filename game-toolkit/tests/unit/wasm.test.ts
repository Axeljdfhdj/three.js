/**
 * Systems backed by WebAssembly (Rapier, Recast) and Yuka, exercised in Node — no browser needed.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Vector3 } from 'three';
import { CharacterBody, PhysicsWorld } from '@gtk/physics';
import { NavigationSystem } from '@gtk/navigation';
import { AIManager, NPC, createCritterBrain, createGuardBrain } from '@gtk/ai';
import { Vector3 as YukaVector3 } from 'yuka';
import { Terrain } from '@gtk/world';

const DT = 1 / 60;

describe( 'PhysicsWorld (Rapier)', () => {

	let physics: PhysicsWorld;
	beforeAll( async () => {

		physics = await PhysicsWorld.create();

	} );

	it( 'a dynamic box falls and rests on a fixed ground box', () => {

		physics.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 20, 0.5, 20 ] }, position: new Vector3( 0, - 0.5, 0 ) } );
		const crate = new Object3D();
		const entry = physics.addBody( crate, { shape: { type: 'box', halfExtents: [ 0.5, 0.5, 0.5 ] }, position: new Vector3( 0, 5, 0 ) } );
		for ( let i = 0; i < 240; i ++ ) physics.fixedUpdate();
		physics.update( DT, 1 );
		expect( entry.body.translation().y ).toBeCloseTo( 0.5, 1 );
		expect( crate.position.y ).toBeCloseTo( 0.5, 1 );

	} );

	it( 'raycast hits the ground with an upward normal; collision events fire', () => {

		const hit = physics.raycast( new Vector3( 3, 10, 3 ), new Vector3( 0, - 1, 0 ), 50 );
		expect( hit ).not.toBeNull();
		expect( hit!.point.y ).toBeCloseTo( 0, 3 );
		expect( hit!.normal.y ).toBeCloseTo( 1, 3 );
		const ball = physics.addBody( new Object3D(), { shape: { type: 'sphere', radius: 0.3 }, position: new Vector3( 5, 3, 5 ), events: true } );
		const onHit = vi.fn();
		physics.onCollision( ball, onHit );
		for ( let i = 0; i < 120; i ++ ) physics.fixedUpdate();
		expect( onHit ).toHaveBeenCalled();
		expect( onHit.mock.calls[ 0 ][ 1 ] ).toBe( true );

	} );

	it( 'Terrain heightfield collider agrees with Terrain.getHeightAt', async () => {

		const world = await PhysicsWorld.create();
		const terrain = new Terrain( { size: 80, segments: 40, seed: 9, heightScale: 12 } );
		world.addBody( null, { type: 'fixed', shape: terrain.heightfieldShape() } );
		world.fixedUpdate();
		let maxErr = 0;
		for ( let i = 0; i < 60; i ++ ) {

			const x = ( Math.sin( i * 12.9898 ) * 0.5 ) * 76, z = ( Math.cos( i * 78.233 ) * 0.5 ) * 76;
			const hit = world.raycast( new Vector3( x, 100, z ), new Vector3( 0, - 1, 0 ), 300 );
			expect( hit, `ray at ${x},${z}` ).not.toBeNull();
			maxErr = Math.max( maxErr, Math.abs( hit!.point.y - terrain.getHeightAt( x, z ) ) );

		}

		expect( maxErr ).toBeLessThan( 0.05 );

	} );

	it( 'CharacterBody walks, climbs a small step, is blocked by a wall, jumps and crouches', async () => {

		const world = await PhysicsWorld.create();
		world.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 30, 0.5, 30 ] }, position: new Vector3( 0, - 0.5, 0 ) } );
		world.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 2, 0.1, 2 ] }, position: new Vector3( 0, 0.1, - 5 ) } ); // 20 cm step
		world.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 5, 2, 0.5 ] }, position: new Vector3( 0, 2, - 12 ) } ); // wall
		const body = new CharacterBody( world, { position: new Vector3( 0, 0.05, 0 ) } );
		const fwd = new Vector3( 0, 0, - 4 );
		for ( let i = 0; i < 30; i ++ ) {

			body.move( new Vector3(), 0, DT ); world.fixedUpdate();

		}

		expect( body.grounded ).toBe( true );
		for ( let i = 0; i < 75; i ++ ) {

			body.move( fwd, 0, DT ); world.fixedUpdate();

		}

		const onStep = body.simulatedPosition.clone();
		expect( onStep.z ).toBeLessThan( - 4 );
		expect( onStep.y ).toBeCloseTo( 0.2, 1 );
		for ( let i = 0; i < 240; i ++ ) {

			body.move( fwd, 0, DT ); world.fixedUpdate();

		}

		expect( body.simulatedPosition.z ).toBeGreaterThan( - 11.6 ); // stopped by the wall
		let jumped = false, maxY = 0;
		for ( let i = 0; i < 90; i ++ ) {

			jumped = body.move( new Vector3(), i === 0 ? 7 : 0, DT ) || jumped; world.fixedUpdate();
			maxY = Math.max( maxY, body.simulatedPosition.y );

		}

		expect( jumped ).toBe( true );
		expect( maxY ).toBeGreaterThan( 0.9 );
		expect( body.grounded ).toBe( true );
		const standing = body.currentHeight;
		expect( body.setCrouched( true ) ).toBe( true );
		expect( body.currentHeight ).toBeLessThan( standing );
		expect( body.setCrouched( false ) ).toBe( true );
		expect( body.currentHeight ).toBeCloseTo( standing );

	} );

} );

describe( 'NavigationSystem (Recast)', () => {

	let nav: NavigationSystem;
	beforeAll( async () => {

		nav = await NavigationSystem.create();
		const ground = new Mesh( new PlaneGeometry( 40, 40 ).rotateX( - Math.PI / 2 ), new MeshBasicMaterial() );
		// a wall across the middle with a gap at x > 12
		const wall = new Mesh( new BoxGeometry( 32, 3, 1 ), new MeshBasicMaterial() );
		wall.position.set( - 4, 1.5, 0 );
		ground.updateMatrixWorld(); wall.updateMatrixWorld();
		expect( nav.build( [ ground, wall ] ) ).toBe( true );

	} );

	it( 'finds a path around a wall', () => {

		const path = nav.findPath( new Vector3( - 10, 0, - 10 ), new Vector3( - 10, 0, 10 ) );
		expect( path.length ).toBeGreaterThan( 2 );
		const last = path[ path.length - 1 ];
		expect( last.distanceTo( new Vector3( - 10, 0, 10 ) ) ).toBeLessThan( 0.5 );
		expect( Math.max( ...path.map( ( p ) => p.x ) ) ).toBeGreaterThan( 12 ); // detoured through the gap
		expect( nav.isReachable( new Vector3( - 10, 0, - 10 ), new Vector3( - 10, 0, 10 ) ) ).toBe( true );

	} );

	it( 'closest/random points lie on the mesh; export/import roundtrip', async () => {

		const c = nav.closestPoint( new Vector3( 3, 3, 3 ) )!;
		expect( c.y ).toBeCloseTo( 0, 0 );
		expect( nav.closestPoint( new Vector3( 3, 7, 3 ) ) ).toBeNull();
		nav.queryHalfExtents.y = 10;
		expect( nav.closestPoint( new Vector3( 3, 7, 3 ) ) ).not.toBeNull();
		for ( let i = 0; i < 50; i ++ ) {

			const r = nav.randomPoint( new Vector3( 0, 0, - 10 ), 5 )!;
			expect( r ).not.toBeNull();
			expect( Math.hypot( r.x, r.z + 10 ) ).toBeLessThanOrEqual( 5 );

		}

		const data = nav.export()!;
		expect( data.byteLength ).toBeGreaterThan( 100 );
		const nav2 = await NavigationSystem.create();
		nav2.load( data );
		expect( nav2.findPath( new Vector3( - 10, 0, - 10 ), new Vector3( - 10, 0, 10 ) ).length ).toBeGreaterThan( 2 );

	} );

} );

describe( 'NPC (Yuka) + navmesh', () => {

	let nav: NavigationSystem;
	beforeAll( async () => {

		nav = await NavigationSystem.create();
		const ground = new Mesh( new PlaneGeometry( 60, 60 ).rotateX( - Math.PI / 2 ), new MeshBasicMaterial() );
		ground.updateMatrixWorld();
		nav.build( [ ground ] );

	} );

	function sim( ai: AIManager, seconds: number, each?: () => void ) {

		for ( let t = 0; t < seconds; t += DT ) {

			each?.();
			ai.fixedUpdate( DT );

		}

	}

	it( 'moveTo follows a navmesh path and arrives', () => {

		const ai = new AIManager();
		const npc = ai.add( new NPC( { position: new Vector3( - 10, 0, 0 ), maxSpeed: 4, pathfinder: ( a, b ) => nav.findPath( a, b ) } ) );
		const arrived = vi.fn();
		npc.events.on( 'arrived', arrived );
		expect( npc.moveTo( new Vector3( 10, 0, 5 ) ) ).toBe( true );
		sim( ai, 10 );
		expect( npc.getPosition().distanceTo( new Vector3( 10, 0, 5 ) ) ).toBeLessThan( 1 );
		expect( npc.hasArrived ).toBe( true );
		expect( arrived ).toHaveBeenCalled();

	} );

	it( 'guard brain: patrol → chase → attack → search when target hides', () => {

		const ai = new AIManager();
		const target = { position: new Vector3( 0, 0, - 30 ) };
		const onAttack = vi.fn();
		const npc = ai.add( new NPC( { position: new Vector3( 0, 0, 0 ), pathfinder: ( a, b ) => nav.findPath( a, b ), viewDistance: 15 } ) );
		npc.blackboard.walkSpeed = 2; npc.blackboard.runSpeed = 5;
		npc.target = target;
		createGuardBrain( npc, { waypoints: [ new Vector3( 5, 0, 0 ), new Vector3( - 5, 0, 0 ) ], onAttack } );
		const states: string[] = [];
		npc.events.on( 'state', ( e ) => states.push( e.to ) );
		sim( ai, 3 );
		expect( [ 'patrol', 'idle' ] ).toContain( ( npc.brain.currentState as unknown as { name: string } ).name );
		// step into view, in front of the guard
		const fwd = npc.getDirection( new YukaVector3() );
		target.position.set( npc.position.x + fwd.x * 8, 0, npc.position.z + fwd.z * 8 );
		sim( ai, 6 );
		expect( states ).toContain( 'chase' );
		expect( states ).toContain( 'attack' );
		expect( onAttack ).toHaveBeenCalled();
		// hide behind an opaque wall: line of sight fails
		npc.lineOfSight = () => false;
		sim( ai, 4 );
		expect( states ).toContain( 'search' );

	} );

	it( 'line-of-sight callback receives the eye and the target chest position', () => {

		const ai = new AIManager();
		const calls: [ number[], number[] ][] = [];
		const npc = ai.add( new NPC( { position: new Vector3( 0, 0, 0 ), eyeHeight: 1.6, lineOfSight: ( from, to ) => {

			calls.push( [ from.toArray(), to.toArray() ] );
			return true;

		} } ) );
		npc.target = { position: new Vector3( 0, 0, 5 ) }; // in front (+Z)
		ai.fixedUpdate( DT );
		expect( npc.canSeeTarget ).toBe( true );
		expect( calls[ 0 ][ 0 ] ).toEqual( [ 0, 1.6, 0 ] );
		expect( calls[ 0 ][ 1 ][ 2 ] ).toBeCloseTo( 5 );
		expect( calls[ 0 ][ 1 ][ 1 ] ).toBeCloseTo( 1.2 );

	} );

	it( 'critter flees from a nearby target and snaps to ground height', () => {

		const ai = new AIManager();
		const target = { position: new Vector3( 1, 0, 0 ) };
		const npc = ai.add( new NPC( { position: new Vector3( 0, 0, 0 ), groundHeight: () => 2 } ) );
		npc.target = target;
		createCritterBrain( npc );
		sim( ai, 2 );
		expect( ( npc.brain.currentState as unknown as { name: string } ).name ).toBe( 'flee' );
		expect( npc.position.x ).toBeLessThan( - 2 );
		expect( npc.position.y ).toBeCloseTo( 2 );

	} );

} );

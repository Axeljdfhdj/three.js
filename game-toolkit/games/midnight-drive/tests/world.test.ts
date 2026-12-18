/**
 * World logic tests (Node, no rendering): layout consistency, lane graph, signals, traffic
 * behaviour (moves, keeps distance, respects red lights) and AI racers completing a lap.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Object3D, Scene, Vector3 } from 'three';
import { PhysicsWorld } from '@gtk/physics';
import {
	LINES, ROUTES, SPAWN, createLayout, gridLanes, onRoad, ringLanes, ringPath, sampleLane, signalAt, hasLights, RING, HWY_W
} from '../world/layout.ts';
import { TrafficSystem } from '../traffic/TrafficSystem.ts';
import { buildRoute } from '../traffic/route.ts';
import { RacerAI } from '../traffic/RacerAI.ts';
import { Vehicle, WORLD_GROUPS } from '../vehicles/Vehicle.ts';
import { carById } from '../vehicles/specs.ts';

let physics: PhysicsWorld;
beforeAll( async () => {

	physics = await PhysicsWorld.create();
	const g = physics.addBody( new Object3D(), { type: 'fixed', shape: { type: 'box', halfExtents: [ 1200, 0.5, 1200 ] }, collisionGroups: WORLD_GROUPS, friction: 0.9 } );
	g.body.setTranslation( { x: 0, y: - 0.5, z: 0 }, true );

} );

describe( 'layout', () => {

	it( 'is deterministic and has every block kind', () => {

		const a = createLayout( 7 ), b = createLayout( 7 );
		expect( JSON.stringify( a.blocks ) ).toBe( JSON.stringify( b.blocks ) );
		expect( a.blocks.length ).toBe( ( LINES - 1 ) ** 2 );
		const kinds = new Set( a.blocks.map( ( x ) => x.kind ) );
		for ( const k of [ 'downtown', 'midrise', 'lowrise', 'parking', 'plaza' ] ) expect( kinds.has( k as never ) ).toBe( true );
		// buildings stay inside their block's inner area
		for ( const bl of a.blocks ) for ( const bd of bl.buildings ) {

			expect( Math.abs( bd.x - bl.x ) + bd.w / 2 ).toBeLessThanOrEqual( bl.size / 2 + 0.01 );
			expect( Math.abs( bd.z - bl.z ) + bd.d / 2 ).toBeLessThanOrEqual( bl.size / 2 + 0.01 );

		}

	} );

	it( 'spawn is on a road, lanes are on roads and connect', () => {

		expect( onRoad( SPAWN.x, SPAWN.z ) ).toBe( true );
		const lanes = gridLanes();
		const p = new Vector3();
		for ( const l of lanes ) {

			sampleLane( l, l.length / 2, p );
			expect( onRoad( p.x, p.z ) ).toBe( true );

		}

		// every lane end has at least one continuation
		const starts = new Set( lanes.map( ( l ) => l.startNode!.i + ',' + l.startNode!.j ) );
		for ( const l of lanes ) expect( starts.has( l.endNode!.i + ',' + l.endNode!.j ) ).toBe( true );

	} );

	it( 'ring is closed, lanes sit inside the highway width on the right-hand side', () => {

		const path = ringPath();
		expect( path[ 0 ].distanceTo( path[ path.length - 1 ] ) ).toBeLessThan( 10 );
		const [ cw ] = ringLanes();
		// clockwise lane on the north straight travels east and sits south (inside) of the centre line
		const p = new Vector3(), t = new Vector3();
		sampleLane( cw, 100, p, t );
		expect( t.x ).toBeGreaterThan( 0.9 );
		expect( p.z ).toBeGreaterThan( - RING );
		expect( p.z ).toBeLessThan( - RING + HWY_W / 2 );

	} );

	it( 'signals: crossing directions are never green together', () => {

		for ( let t = 0; t < 60; t += 0.25 ) for ( let i = 1; i < 4; i ++ ) {

			const a = signalAt( i, 2, 'x', t ), b = signalAt( i, 2, 'z', t );
			expect( a === 'green' && b === 'green' ).toBe( false );
			expect( a !== 'red' && b !== 'red' ).toBe( false );

		}

	} );

	it( 'routes build with checkpoints and sane speeds', () => {

		for ( const def of ROUTES ) {

			const r = buildRoute( def );
			expect( r.points.length ).toBeGreaterThan( 20 );
			expect( r.checkpoints.length ).toBeGreaterThanOrEqual( def.points.length - 1 );
			expect( Math.min( ...r.vmax ) ).toBeGreaterThan( 5 );
			for ( const p of r.points ) {

				const nearRing = Math.abs( Math.max( Math.abs( p.x ), Math.abs( p.z ) ) - RING ) < 40;
				expect( onRoad( p.x, p.z ) || nearRing || Math.abs( p.x ) > 440 || Math.abs( p.z ) > 440 ).toBe( true );

			}

		}

	} );

} );

describe( 'traffic', () => {

	it( 'drives, keeps distance and stops for red lights', () => {

		const traffic = new TrafficSystem( { scene: new Scene(), physics, gridCount: 40, ringCount: 0, seed: 5 } );
		traffic.focus.set( 0, 0, 0 );
		traffic.respawnAll();
		const start = traffic.cars.map( ( c ) => c.pos.clone() );
		let violations = 0, entered = 0, minGap = Infinity;
		const prevTurn = traffic.cars.map( () => false );
		const prevLane = traffic.cars.map( ( c ) => c.lane );
		for ( let k = 0; k < 60 * 60; k ++ ) {

			traffic.fixedUpdate( 1 / 60 );
			physics.fixedUpdate();
			traffic.cars.forEach( ( c, i ) => {

				const inTurn = !! c.turn;
				if ( inTurn && ! prevTurn[ i ] ) {

					entered ++;
					const n = prevLane[ i ].endNode!;
					// red at the moment of entering (yellow is allowed)
					if ( hasLights( n.i, n.j ) && signalAt( n.i, n.j, prevLane[ i ].axis!, traffic.time ) === 'red' && signalAt( n.i, n.j, prevLane[ i ].axis!, traffic.time - 1.5 ) === 'red' ) violations ++;

				}

				prevTurn[ i ] = inTurn;
				if ( ! inTurn ) prevLane[ i ] = c.lane;

			} );
			if ( k % 30 === 0 ) for ( const a of traffic.cars ) for ( const b of traffic.cars ) if ( a !== b && a.active && b.active && a.lane === b.lane && ! a.turn && ! b.turn ) minGap = Math.min( minGap, a.pos.distanceTo( b.pos ) );

		}

		const moved = traffic.cars.filter( ( c, i ) => c.pos.distanceTo( start[ i ] ) > 50 ).length;
		console.log( `traffic: ${moved}/40 moved >50 m, ${entered} intersection entries, ${violations} red-light violations, min same-lane gap ${minGap.toFixed( 1 )} m` );
		expect( moved ).toBeGreaterThan( 25 );
		expect( entered ).toBeGreaterThan( 40 );
		expect( violations ).toBe( 0 );
		expect( minGap ).toBeGreaterThan( 3.5 );

	} );

} );

describe( 'racer AI', () => {

	it( 'completes the downtown loop', () => {

		const route = buildRoute( ROUTES.find( ( r ) => r.id === 'downtown-loop' )! );
		const v = new Vehicle( physics, carById( 'raijin' ), new Vector3( route.start.pos.x, 0.6, route.start.pos.z ), route.start.heading );
		const ai = new RacerAI( v, route, { skill: 1, lineOffset: 0 } );
		ai.enabled = true;
		let t = 0, cps = 0;
		while ( t < 240 && ! ai.tracker.finished ) {

			ai.fixedUpdate( 1 / 60, [] );
			v.fixedUpdate( 1 / 60 );
			physics.fixedUpdate();
			physics.update( 1 / 60, 1 );
			if ( ai.tracker.checkCheckpoint( v.position, 18 ) ) cps ++;
			t += 1 / 60;

		}

		console.log( `racer: finished=${ai.tracker.finished} in ${t.toFixed( 1 )} s, ${cps} checkpoints, length ${route.length.toFixed( 0 )} m × ${route.def.laps}` );
		expect( ai.tracker.finished ).toBe( true );
		expect( t ).toBeLessThan( 150 );
		v.dispose();

	} );

} );

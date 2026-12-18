import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Dungeon, Noise, SeededRandom, Terrain, Tile, hashString, poissonDisk, scatterPoints } from '@gtk/world';

describe( 'SeededRandom / Noise', () => {

	it( 'is deterministic per seed and in range', () => {

		const a = new SeededRandom( 'world-1' ), b = new SeededRandom( 'world-1' ), c = new SeededRandom( 'world-2' );
		const sa = Array.from( { length: 20 }, () => a.random() );
		const sb = Array.from( { length: 20 }, () => b.random() );
		const sc = Array.from( { length: 20 }, () => c.random() );
		expect( sa ).toEqual( sb );
		expect( sa ).not.toEqual( sc );
		expect( sa.every( ( v ) => v >= 0 && v < 1 ) ).toBe( true );
		const r = new SeededRandom( 3 );
		for ( let i = 0; i < 200; i ++ ) {

			const n = r.int( 2, 5 );
			expect( n ).toBeGreaterThanOrEqual( 2 );
			expect( n ).toBeLessThanOrEqual( 5 );

		}

		expect( hashString( 'abc' ) ).toBe( hashString( 'abc' ) );
		const n1 = new Noise( 7 ), n2 = new Noise( 7 );
		let min = Infinity, max = - Infinity;
		for ( let i = 0; i < 2000; i ++ ) {

			const v = n1.noise2D( i * 0.37, i * 0.11 );
			expect( v ).toBe( n2.noise2D( i * 0.37, i * 0.11 ) );
			min = Math.min( min, v ); max = Math.max( max, v );

		}

		expect( min ).toBeGreaterThanOrEqual( - 1.001 );
		expect( max ).toBeLessThanOrEqual( 1.001 );
		expect( max - min ).toBeGreaterThan( 1 );

	} );

} );

describe( 'Terrain', () => {

	const terrain = new Terrain( { size: 64, segments: 32, seed: 42, flatten: [ { x: 0, z: 0, radius: 6 } ] } );

	it( 'getHeightAt matches mesh vertices exactly at grid points', () => {

		const pos = terrain.mesh.geometry.attributes.position;
		for ( let i = 0; i < pos.count; i += 37 ) {

			const w = terrain.mesh.localToWorld( new Vector3().fromBufferAttribute( pos, i ) );
			expect( terrain.getHeightAt( w.x, w.z ) ).toBeCloseTo( w.y, 4 );

		}

	} );

	it( 'flattened area is level and the result is deterministic', () => {

		const h0 = terrain.getHeightAt( 0, 0 );
		expect( terrain.getHeightAt( 2, 1 ) ).toBeCloseTo( h0, 3 );
		expect( terrain.getSlopeAt( 1, 1 ) ).toBeLessThan( 0.05 );
		const again = new Terrain( { size: 64, segments: 32, seed: 42, flatten: [ { x: 0, z: 0, radius: 6 } ] } );
		expect( again.getHeightAt( 17.3, - 9.1 ) ).toBe( terrain.getHeightAt( 17.3, - 9.1 ) );
		const n = terrain.getNormalAt( 20, 20 );
		expect( n.length() ).toBeCloseTo( 1, 5 );
		expect( n.y ).toBeGreaterThan( 0 );

	} );

} );

describe( 'scatter', () => {

	it( 'poisson points respect min distance and bounds', () => {

		const pts = poissonDisk( 50, 50, 3, new SeededRandom( 1 ) );
		expect( pts.length ).toBeGreaterThan( 100 );
		for ( let i = 0; i < pts.length; i ++ ) {

			expect( pts[ i ].x ).toBeGreaterThanOrEqual( 0 );
			expect( pts[ i ].x ).toBeLessThanOrEqual( 50 );
			for ( let j = i + 1; j < pts.length; j ++ ) {

				expect( Math.hypot( pts[ i ].x - pts[ j ].x, pts[ i ].z - pts[ j ].z ) ).toBeGreaterThanOrEqual( 3 - 1e-9 );

			}

		}

	} );

	it( 'scatterPoints applies exclusion, height rules and maxCount', () => {

		const pts = scatterPoints( { size: 60, minDistance: 2, seed: 5, heightAt: ( x ) => x, minHeight: 0, exclude: [ { x: 10, z: 0, radius: 8 } ], maxCount: 50 } );
		expect( pts.length ).toBeLessThanOrEqual( 50 );
		expect( pts.length ).toBeGreaterThan( 10 );
		for ( const p of pts ) {

			expect( p.x ).toBeGreaterThanOrEqual( 0 );
			expect( p.y ).toBeCloseTo( p.x );
			expect( Math.hypot( p.x - 10, p.z ) ).toBeGreaterThanOrEqual( 8 );

		}

	} );

} );

describe( 'Dungeon', () => {

	it( 'all floor tiles are connected for many seeds', () => {

		for ( let seed = 1; seed <= 25; seed ++ ) {

			const d = new Dungeon( { width: 48, height: 48, seed } );
			expect( d.rooms.length ).toBeGreaterThan( 3 );
			let floors = 0;
			for ( let y = 0; y < d.height; y ++ ) for ( let x = 0; x < d.width; x ++ ) {

				const t = d.get( x, y );
				if ( t === Tile.Floor || t === Tile.Door ) floors ++;
				// borders are never walkable
				if ( x === 0 || y === 0 || x === d.width - 1 || y === d.height - 1 ) expect( t === Tile.Floor ).toBe( false );

			}

			expect( d.reachableFloorCount() ).toBe( floors );

		}

	} );

} );

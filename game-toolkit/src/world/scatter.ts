import { InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Material } from 'three';
import { SeededRandom } from './random.ts';

/**
 * Bridson Poisson-disk sampling in a rectangle: evenly spaced, natural-looking points with
 * a guaranteed minimum distance. Deterministic for a given seed.
 */
export function poissonDisk( width: number, depth: number, minDistance: number, rng: SeededRandom = new SeededRandom( 1 ), maxAttempts = 30, maxPoints = Infinity ): { x: number; z: number }[] {

	const cell = minDistance / Math.SQRT2;
	const gw = Math.ceil( width / cell ), gd = Math.ceil( depth / cell );
	const grid = new Int32Array( gw * gd ).fill( - 1 );
	const points: { x: number; z: number }[] = [];
	const active: number[] = [];
	const add = ( x: number, z: number ) => {

		points.push( { x, z } );
		active.push( points.length - 1 );
		grid[ Math.floor( z / cell ) * gw + Math.floor( x / cell ) ] = points.length - 1;

	};

	add( rng.random() * width, rng.random() * depth );
	while ( active.length && points.length < maxPoints ) {

		const ai = Math.floor( rng.random() * active.length );
		const p = points[ active[ ai ] ];
		let found = false;
		for ( let k = 0; k < maxAttempts; k ++ ) {

			const a = rng.random() * Math.PI * 2;
			const r = minDistance * ( 1 + rng.random() );
			const x = p.x + Math.cos( a ) * r, z = p.z + Math.sin( a ) * r;
			if ( x < 0 || z < 0 || x >= width || z >= depth ) continue;
			const gx = Math.floor( x / cell ), gz = Math.floor( z / cell );
			let ok = true;
			for ( let dz = - 2; dz <= 2 && ok; dz ++ ) for ( let dx = - 2; dx <= 2 && ok; dx ++ ) {

				const nx = gx + dx, nz = gz + dz;
				if ( nx < 0 || nz < 0 || nx >= gw || nz >= gd ) continue;
				const idx = grid[ nz * gw + nx ];
				if ( idx >= 0 && Math.hypot( points[ idx ].x - x, points[ idx ].z - z ) < minDistance ) ok = false;

			}

			if ( ok ) {

				add( x, z );
				found = true;
				break;

			}

		}

		if ( ! found ) active.splice( ai, 1 );

	}

	return points;

}

export interface ScatterRules {
	/** Area centered on the origin. */
	size: number;
	minDistance: number;
	seed?: number | string;
	/** Height function (e.g. `terrain.getHeightAt`). */
	heightAt?: ( x: number, z: number ) => number;
	slopeAt?: ( x: number, z: number ) => number;
	minHeight?: number;
	maxHeight?: number;
	maxSlope?: number;
	/** Keep-out circles. */
	exclude?: { x: number; z: number; radius: number }[];
	/** Extra density mask 0..1 (e.g. noise) — points are kept with that probability. */
	density?: ( x: number, z: number ) => number;
	maxCount?: number;
}

/** Poisson points filtered by height / slope / exclusion rules, returned as world positions. */
export function scatterPoints( rules: ScatterRules ): Vector3[] {

	const rng = new SeededRandom( rules.seed ?? 1 );
	const half = rules.size / 2;
	const out: Vector3[] = [];
	for ( const p of poissonDisk( rules.size, rules.size, rules.minDistance, rng ) ) {

		const x = p.x - half, z = p.z - half;
		const y = rules.heightAt ? rules.heightAt( x, z ) : 0;
		if ( rules.minHeight !== undefined && y < rules.minHeight ) continue;
		if ( rules.maxHeight !== undefined && y > rules.maxHeight ) continue;
		if ( rules.maxSlope !== undefined && rules.slopeAt && rules.slopeAt( x, z ) > rules.maxSlope ) continue;
		if ( rules.exclude?.some( ( e ) => Math.hypot( e.x - x, e.z - z ) < e.radius ) ) continue;
		if ( rules.density && rng.random() > rules.density( x, z ) ) continue;
		out.push( new Vector3( x, y, z ) );
		if ( rules.maxCount && out.length >= rules.maxCount ) break;

	}

	return out;

}

/**
 * Build one InstancedMesh (single draw call) for many copies of a geometry at the given
 * positions with random yaw and scale.
 */
export function createInstances( geometry: BufferGeometry, material: Material | Material[], positions: Vector3[], options: { seed?: number | string; scale?: [ number, number ]; randomYaw?: boolean; castShadow?: boolean; receiveShadow?: boolean; sink?: number } = {} ): InstancedMesh {

	const rng = new SeededRandom( options.seed ?? 7 );
	const mesh = new InstancedMesh( geometry, material, positions.length );
	const m = new Matrix4();
	const q = new Quaternion();
	const s = new Vector3();
	const up = new Vector3( 0, 1, 0 );
	const [ smin, smax ] = options.scale ?? [ 0.8, 1.2 ];
	positions.forEach( ( p, i ) => {

		q.setFromAxisAngle( up, options.randomYaw === false ? 0 : rng.random() * Math.PI * 2 );
		s.setScalar( rng.range( smin, smax ) );
		m.compose( new Vector3( p.x, p.y - ( options.sink ?? 0 ), p.z ), q, s );
		mesh.setMatrixAt( i, m );

	} );
	mesh.instanceMatrix.needsUpdate = true;
	mesh.castShadow = options.castShadow ?? true;
	mesh.receiveShadow = options.receiveShadow ?? true;
	mesh.computeBoundingSphere();
	return mesh;

}

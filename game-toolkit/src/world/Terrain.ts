import { BufferAttribute, Color, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3, type Material } from 'three';
import { Noise } from './noise.ts';

export interface TerrainColorBand {
	/** Upper height bound (world units) of this band. */
	height: number;
	color: number;
}

export interface TerrainOptions {
	/** World size in meters (square). Default 128. */
	size?: number;
	/** Grid subdivisions per side. Default 128. */
	segments?: number;
	seed?: number | string;
	/** Max height in meters. Default 18. */
	heightScale?: number;
	/** Feature size: higher = smaller hills. Default 0.012. */
	frequency?: number;
	octaves?: number;
	/** Blend of ridged mountains (0..1). Default 0.35. */
	ridged?: number;
	/** Domain warp strength for more organic shapes. Default 20. */
	warp?: number;
	/** Fall off toward the edges to form an island. Default false. */
	island?: boolean;
	/** Heights are shifted so this proportion sits below 0 (water). Default 0. */
	baseHeight?: number;
	/** Flat circular areas (spawn points, villages). */
	flatten?: { x: number; z: number; radius: number; height?: number; falloff?: number }[];
	colors?: TerrainColorBand[];
	/** Color used on steep slopes. */
	rockColor?: number;
	/** Slope (0 = flat, 1 = vertical) above which rock color blends in. Default 0.45. */
	rockSlope?: number;
	material?: Material;
}

const DEFAULT_BANDS: TerrainColorBand[] = [
	{ height: 0.4, color: 0xd8c38a }, // sand
	{ height: 6, color: 0x5d8f3a }, // grass
	{ height: 11, color: 0x47702c }, // forest
	{ height: 15, color: 0x7a7468 }, // rock
	{ height: 1e9, color: 0xf2f4f7 } // snow
];

const _n = new Vector3();

/**
 * Procedural heightmap terrain: domain-warped fBm + ridged noise, optional island falloff
 * and flattened areas, vertex-colored by height and slope. Exposes bilinear `getHeightAt`
 * and a ready-to-use Rapier heightfield description (`heightfieldShape()`).
 */
export class Terrain {

	readonly size: number;
	readonly segments: number;
	/** Row-major heights: `heights[ iz * ( segments + 1 ) + ix ]`. */
	readonly heights: Float32Array;
	readonly mesh: Mesh<PlaneGeometry, Material>;
	readonly minHeight: number;
	readonly maxHeight: number;

	constructor( options: TerrainOptions = {} ) {

		this.size = options.size ?? 128;
		this.segments = options.segments ?? 128;
		const n = this.segments + 1;
		this.heights = new Float32Array( n * n );

		const noise = new Noise( options.seed ?? 1 );
		const warpNoise = new Noise( `${options.seed ?? 1}-warp` );
		const freq = options.frequency ?? 0.012;
		const heightScale = options.heightScale ?? 18;
		const ridged = options.ridged ?? 0.35;
		const warp = options.warp ?? 20;
		const octaves = options.octaves ?? 5;
		const half = this.size / 2;
		let min = Infinity, max = - Infinity;

		const sampleRaw = ( x: number, z: number ): number => {

			const wx = x + warpNoise.noise2D( x * freq * 0.5, z * freq * 0.5 ) * warp;
			const wz = z + warpNoise.noise2D( x * freq * 0.5 + 100, z * freq * 0.5 + 100 ) * warp;
			const base = noise.fbm2D( wx * freq, wz * freq, octaves ) * 0.5 + 0.5;
			const ridge = noise.ridged2D( wx * freq * 0.7 + 50, wz * freq * 0.7 + 50, octaves );
			let h = ( base * ( 1 - ridged ) + ridge * ridged ) ** 1.6;
			if ( options.island ) {

				const d = Math.min( 1, Math.hypot( x, z ) / half );
				h = h * ( 1 - d ** 3 ) - d ** 4 * 0.25;

			}

			return h * heightScale - ( options.baseHeight ?? 0 );

		};

		// Flat areas without an explicit height use the natural height at their center.
		const flats = ( options.flatten ?? [] ).map( ( f ) => ( { ...f, height: f.height ?? sampleRaw( f.x, f.z ), falloff: f.falloff ?? f.radius } ) );

		for ( let iz = 0; iz < n; iz ++ ) {

			for ( let ix = 0; ix < n; ix ++ ) {

				const x = - half + ( ix / this.segments ) * this.size;
				const z = - half + ( iz / this.segments ) * this.size;
				let h = sampleRaw( x, z );
				for ( const f of flats ) {

					const d = Math.hypot( x - f.x, z - f.z );
					if ( d < f.radius + f.falloff ) {

						const t = d <= f.radius ? 1 : 1 - ( d - f.radius ) / f.falloff;
						const s = t * t * ( 3 - 2 * t );
						h += ( f.height - h ) * s;

					}

				}

				this.heights[ iz * n + ix ] = h;
				min = Math.min( min, h );
				max = Math.max( max, h );

			}

		}

		this.minHeight = min;
		this.maxHeight = max;

		const geometry = new PlaneGeometry( this.size, this.size, this.segments, this.segments );
		geometry.rotateX( - Math.PI / 2 );
		const pos = geometry.getAttribute( 'position' );
		for ( let i = 0; i < pos.count; i ++ ) pos.setY( i, this.heights[ i ] );
		geometry.computeVertexNormals();

		const bands = options.colors ?? DEFAULT_BANDS;
		const rock = new Color( options.rockColor ?? 0x6e665c );
		const rockSlope = options.rockSlope ?? 0.45;
		const normals = geometry.getAttribute( 'normal' );
		const colors = new Float32Array( pos.count * 3 );
		const c = new Color();
		const c2 = new Color();
		for ( let i = 0; i < pos.count; i ++ ) {

			const h = this.heights[ i ];
			let b = 0;
			while ( b < bands.length - 1 && h > bands[ b ].height ) b ++;
			c.setHex( bands[ b ].color );
			// Soft blend with the previous band near the boundary.
			if ( b > 0 ) {

				const prev = bands[ b - 1 ];
				const t = Math.min( 1, ( h - prev.height ) / 1.5 );
				c.lerpColors( c2.setHex( prev.color ), c, t );

			}

			const slope = 1 - normals.getY( i );
			if ( slope > rockSlope ) c.lerp( rock, Math.min( 1, ( slope - rockSlope ) * 4 ) );
			// Subtle per-vertex variation breaks up flat color.
			const v = 0.94 + ( ( Math.sin( i * 12.9898 ) * 43758.5453 ) % 1 + 1 ) % 1 * 0.12;
			colors[ i * 3 ] = c.r * v;
			colors[ i * 3 + 1 ] = c.g * v;
			colors[ i * 3 + 2 ] = c.b * v;

		}

		geometry.setAttribute( 'color', new BufferAttribute( colors, 3 ) );
		geometry.computeBoundingBox();
		geometry.computeBoundingSphere();

		const material = options.material ?? new MeshStandardMaterial( { vertexColors: true, roughness: 0.95, metalness: 0 } );
		this.mesh = new Mesh( geometry, material );
		this.mesh.name = 'Terrain';
		this.mesh.receiveShadow = true;
		this.mesh.castShadow = false;

	}

	/** Bilinearly interpolated height at world (x, z); clamps outside the terrain. */
	getHeightAt( x: number, z: number ): number {

		const seg = this.segments;
		const fx = Math.min( seg, Math.max( 0, ( ( x + this.size / 2 ) / this.size ) * seg ) );
		const fz = Math.min( seg, Math.max( 0, ( ( z + this.size / 2 ) / this.size ) * seg ) );
		const ix = Math.min( seg - 1, Math.floor( fx ) ), iz = Math.min( seg - 1, Math.floor( fz ) );
		const tx = fx - ix, tz = fz - iz;
		const n = seg + 1;
		const h = this.heights;
		// Match the triangle split used by PlaneGeometry (a-b-d / b-c-d diagonal).
		const h00 = h[ iz * n + ix ], h10 = h[ iz * n + ix + 1 ], h01 = h[ ( iz + 1 ) * n + ix ], h11 = h[ ( iz + 1 ) * n + ix + 1 ];
		if ( tx + tz <= 1 ) return h00 + ( h10 - h00 ) * tx + ( h01 - h00 ) * tz;
		return h11 + ( h01 - h11 ) * ( 1 - tx ) + ( h10 - h11 ) * ( 1 - tz );

	}

	/** Approximate surface normal at (x, z). */
	getNormalAt( x: number, z: number, out = new Vector3() ): Vector3 {

		const e = this.size / this.segments;
		const hl = this.getHeightAt( x - e, z ), hr = this.getHeightAt( x + e, z );
		const hd = this.getHeightAt( x, z - e ), hu = this.getHeightAt( x, z + e );
		return out.set( hl - hr, 2 * e, hd - hu ).normalize();

	}

	/** Slope 0 (flat) .. 1 (vertical). */
	getSlopeAt( x: number, z: number ): number {

		return 1 - this.getNormalAt( x, z, _n ).y;

	}

	/**
	 * Rapier heightfield description, matching the visual mesh exactly when the body is placed
	 * at the terrain mesh origin. Pass it as `shape` to `PhysicsWorld.addBody(null, { type: 'fixed', shape })`.
	 */
	heightfieldShape(): { type: 'heightfield'; rows: number; cols: number; heights: Float32Array; size: { x: number; y: number; z: number } } {

		const n = this.segments + 1;
		const colMajor = new Float32Array( n * n );
		for ( let iz = 0; iz < n; iz ++ ) for ( let ix = 0; ix < n; ix ++ ) colMajor[ ix * n + iz ] = this.heights[ iz * n + ix ];
		return { type: 'heightfield', rows: this.segments, cols: this.segments, heights: colMajor, size: { x: this.size, y: 1, z: this.size } };

	}

	dispose(): void {

		this.mesh.geometry.dispose();
		( this.mesh.material as Material ).dispose();

	}

}

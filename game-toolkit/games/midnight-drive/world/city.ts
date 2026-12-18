/**
 * Builds the Midnight Drive city from `layout.ts`: roads + markings, sidewalks, instanced
 * buildings with procedural windows, neon signs, streetlights with light pools and wet-road
 * reflections, traffic signals, parking lots, the highway ring with guard rails, river
 * bridges, the mountain tunnel, sky — plus static colliders (one fixed body, many cuboids).
 *
 * Draw calls are kept low by merging static geometry per material and instancing repeats.
 */
import {
	AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DynamicDrawUsage, Group, InstancedBufferAttribute,
	InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, Quaternion, SphereGeometry, TubeGeometry,
	CatmullRomCurve3, Vector3, ConeGeometry, type Material
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '@gtk/physics';
import { Noise, SeededRandom } from '@gtk/world';
import { WORLD_GROUPS } from '../vehicles/Vehicle.ts';
import { CARS } from '../vehicles/specs.ts';
import { buildTrafficGeometry, glowTexture, trafficMaterials } from '../vehicles/carModel.ts';
import {
	CONNECTORS, CURB_H, HALF, HWY_LANE, HWY_W, LANE_W, LINES, MOUNTAIN_Z1, PITCH, RING, RIVER_BED, RIVER_Z0, RIVER_Z1, ROAD_W, SIDEWALK,
	TUNNEL_X0, TUNNEL_X1, WATER_Y, WORLD_LIMIT, createLayout, hasLights, lineCoord, ringPath, roadSegments, signalAt, type CityLayout, type Signal
} from './layout.ts';
import { NEON_SIGNS, createAsphaltMaterial, createFacadeMaterial, createNeonMaterial, createSidewalkMaterial, createSkyDome, createStreakMaterial } from './materials.ts';

const _m = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _up = new Vector3( 0, 1, 0 ), _c = new Color();

/** Collects geometries per material key, merged into one mesh each at the end. */
class Batch {

	private parts = new Map<string, BufferGeometry[]>();
	add( key: string, g: BufferGeometry ): void {

		let g2 = g.index ? g.toNonIndexed() : g;
		if ( ! g2.attributes.uv ) g2.setAttribute( 'uv', new BufferAttribute( new Float32Array( g2.attributes.position.count * 2 ), 2 ) );
		for ( const k of Object.keys( g2.attributes ) ) if ( k !== 'position' && k !== 'normal' && k !== 'uv' ) g2.deleteAttribute( k );
		if ( ! g2.attributes.normal ) g2.computeVertexNormals();
		g2 = g2.clone();
		( this.parts.get( key ) ?? this.parts.set( key, [] ).get( key )! ).push( g2 );

	}

	build( materials: Record<string, Material>, parent: Object3D, opts: { receive?: string[]; cast?: string[] } = {} ): void {

		for ( const [ key, list ] of this.parts ) {

			if ( ! list.length ) continue;
			const geo = mergeGeometries( list );
			if ( ! geo ) continue;
			const mesh = new Mesh( geo, materials[ key ] );
			mesh.name = 'city:' + key;
			mesh.receiveShadow = opts.receive?.includes( key ) ?? false;
			mesh.castShadow = opts.cast?.includes( key ) ?? false;
			mesh.matrixAutoUpdate = false;
			mesh.updateMatrix();
			parent.add( mesh );

		}

	}

}

/** Horizontal quad (top-facing) with world-space UVs (metres / uvScale). */
function flatQuad( x: number, z: number, w: number, d: number, y: number, uvScale = 24, rotY = 0 ): BufferGeometry {

	const g = new PlaneGeometry( w, d ).rotateX( - Math.PI / 2 );
	if ( rotY ) g.rotateY( rotY );
	g.translate( x, y, z );
	const pos = g.attributes.position, uv = g.attributes.uv;
	for ( let i = 0; i < pos.count; i ++ ) uv.setXY( i, pos.getX( i ) / uvScale, pos.getZ( i ) / uvScale );
	return g;

}

/** Ribbon along a polyline (closed or open) between lateral offsets o0..o1, at height y. */
function ribbon( pts: Vector3[], o0: number, o1: number, y: number, closed: boolean, uvScale = 24 ): BufferGeometry {

	const n = pts.length;
	const count = closed ? n + 1 : n;
	const pos = new Float32Array( count * 2 * 3 ), uv = new Float32Array( count * 2 * 2 ), nor = new Float32Array( count * 2 * 3 );
	const idx: number[] = [];
	const t = new Vector3(), side = new Vector3();
	for ( let k = 0; k < count; k ++ ) {

		const i = k % n;
		const prev = pts[ ( i - 1 + n ) % n ], next = pts[ ( i + 1 ) % n ];
		if ( ! closed && i === 0 ) t.subVectors( pts[ 1 ], pts[ 0 ] );
		else if ( ! closed && i === n - 1 ) t.subVectors( pts[ n - 1 ], pts[ n - 2 ] );
		else t.subVectors( next, prev );
		t.y = 0;
		t.normalize();
		side.set( - t.z, 0, t.x ); // right of travel
		const p = pts[ i ];
		for ( let s = 0; s < 2; s ++ ) {

			const o = s ? o1 : o0;
			const j = ( k * 2 + s );
			pos[ j * 3 ] = p.x + side.x * o;
			pos[ j * 3 + 1 ] = y;
			pos[ j * 3 + 2 ] = p.z + side.z * o;
			nor[ j * 3 + 1 ] = 1;
			uv[ j * 2 ] = pos[ j * 3 ] / uvScale;
			uv[ j * 2 + 1 ] = pos[ j * 3 + 2 ] / uvScale;

		}

		if ( k < count - 1 ) {

			const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
			// winding so the face points up (+Y)
			idx.push( a, c, b, b, c, d );

		}

	}

	const g = new BufferGeometry();
	g.setAttribute( 'position', new BufferAttribute( pos, 3 ) );
	g.setAttribute( 'normal', new BufferAttribute( nor, 3 ) );
	g.setAttribute( 'uv', new BufferAttribute( uv, 2 ) );
	g.setIndex( idx );
	// make sure faces point up regardless of path orientation
	g.computeVertexNormals();
	if ( g.attributes.normal.getY( 0 ) < 0 ) {

		const ix = g.index!.array as Uint16Array | Uint32Array;
		for ( let i = 0; i < ix.length; i += 3 ) {

			const tmp = ix[ i + 1 ];
			ix[ i + 1 ] = ix[ i + 2 ];
			ix[ i + 2 ] = tmp;

		}

		g.computeVertexNormals();

	}

	return g;

}

export interface StaticLight { x: number; y: number; z: number; color: number }

export interface City {
	group: Group;
	layout: CityLayout;
	/** Call each frame with sim time (updates signals, blinking lights). */
	update( time: number, cameraPos: Vector3 ): void;
	/** Draws the pre-rendered map into a minimap canvas. */
	drawMap( ctx: CanvasRenderingContext2D, toScreen: ( x: number, z: number ) => [ number, number ] ) : void;
	/** Full-map canvas for the pause-menu map (world ±WORLD_LIMIT). */
	mapCanvas: HTMLCanvasElement;
	setWet( amount: number ): void;
	setDetail( level: number ): void;
	/** Parked cars (static) positions for drift-zone obstacles. */
	waterY: number;
}

export interface CityOptions {
	quality: 'low' | 'medium' | 'high' | 'ultra';
	seed?: number;
}

export function buildCity( physics: PhysicsWorld, opts: CityOptions ): City {

	const layout = createLayout( opts.seed ?? 7 );
	const group = new Group();
	group.name = 'city';
	const R = physics.R;
	const fixed = physics.world.createRigidBody( R.RigidBodyDesc.fixed() );
	const collider = ( hx: number, hy: number, hz: number, x: number, y: number, z: number, rotY = 0, friction = 0.9 ) => {

		const d = R.ColliderDesc.cuboid( hx, hy, hz ).setTranslation( x, y, z ).setCollisionGroups( WORLD_GROUPS ).setFriction( friction ).setRestitution( 0.1 );
		if ( rotY ) {

			_q.setFromAxisAngle( _up, rotY );
			d.setRotation( { x: _q.x, y: _q.y, z: _q.z, w: _q.w } );

		}

		physics.world.createCollider( d, fixed );

	};

	/** Thin wall collider between two points (guard rails, barriers). */
	const wallBetween = ( a: Vector3, b: Vector3, height: number, thick: number, y0 = 0 ) => {

		const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot( dx, dz );
		collider( thick / 2, height / 2, len / 2 + 0.2, ( a.x + b.x ) / 2, y0 + height / 2, ( a.z + b.z ) / 2, Math.atan2( dx, dz ), 0.2 );

	};

	const rng = new SeededRandom( 99 );
	const batch = new Batch();
	const lowQ = opts.quality === 'low';
	const lights: StaticLight[] = []; // streetlights (pools + streaks)
	const streaks: { x: number; z: number; color: number; w: number; len: number }[] = [];
	const cityHalf = HALF + ROAD_W / 2;

	// ------------------------------------------------------------ ground, river, grid asphalt
	const groundMat = new MeshStandardMaterial( { color: 0x0c100e, roughness: 0.95, metalness: 0 } );
	const north = flatQuad( 0, ( - WORLD_LIMIT + RIVER_Z0 ) / 2, WORLD_LIMIT * 2, WORLD_LIMIT + RIVER_Z0, - 0.05, 30 );
	const south = flatQuad( 0, ( RIVER_Z1 + WORLD_LIMIT ) / 2, WORLD_LIMIT * 2, WORLD_LIMIT - RIVER_Z1, - 0.05, 30 );
	batch.add( 'ground', north );
	batch.add( 'ground', south );
	collider( WORLD_LIMIT, 5, ( WORLD_LIMIT + RIVER_Z0 ) / 2, 0, - 5, ( - WORLD_LIMIT + RIVER_Z0 ) / 2 );
	collider( WORLD_LIMIT, 5, ( WORLD_LIMIT - RIVER_Z1 ) / 2, 0, - 5, ( RIVER_Z1 + WORLD_LIMIT ) / 2 );
	// river bed + embankments
	collider( WORLD_LIMIT, 1, ( RIVER_Z1 - RIVER_Z0 ) / 2, 0, RIVER_BED - 1, ( RIVER_Z0 + RIVER_Z1 ) / 2 );
	for ( const z of [ RIVER_Z0, RIVER_Z1 ] ) {

		const g = new BoxGeometry( WORLD_LIMIT * 2, - RIVER_BED, 1.2 ).translate( 0, RIVER_BED / 2, z + ( z === RIVER_Z0 ? 0.6 : - 0.6 ) );
		batch.add( 'concrete', g );

	}

	const water = new Mesh( new PlaneGeometry( WORLD_LIMIT * 2, RIVER_Z1 - RIVER_Z0 ).rotateX( - Math.PI / 2 ), new MeshStandardMaterial( { color: 0x050a12, roughness: 0.06, metalness: 0.9, envMapIntensity: 1.6 } ) );
	water.position.set( 0, WATER_Y, ( RIVER_Z0 + RIVER_Z1 ) / 2 );
	group.add( water );
	// world edge walls
	for ( const s of [ - 1, 1 ] ) {

		collider( 2, 10, WORLD_LIMIT, s * WORLD_LIMIT, 10, 0 );
		collider( WORLD_LIMIT, 10, 2, 0, 10, s * WORLD_LIMIT );

	}

	batch.add( 'asphalt', flatQuad( 0, 0, cityHalf * 2, cityHalf * 2, 0, 24 ) );

	// ------------------------------------------------------------ markings
	const paint = ( x: number, z: number, w: number, d: number, key = 'paintW' ) => batch.add( key, flatQuad( x, z, w, d, 0.012, 1 ) );
	for ( const seg of roadSegments() ) {

		const len = seg.b - seg.a, mid = ( seg.a + seg.b ) / 2;
		const along = ( t: number, off: number, w: number, d: number, key?: string ) => seg.axis === 'x' ? paint( t, seg.c + off, d, w, key ) : paint( seg.c + off, t, w, d, key );
		// double yellow centre
		along( mid, - 0.18, 0.14, len - 4, 'paintY' );
		along( mid, 0.18, 0.14, len - 4, 'paintY' );
		// dashed lane dividers
		for ( const off of [ - LANE_W - 0.2, LANE_W + 0.2 ] ) for ( let t = seg.a + 4; t < seg.b - 4; t += 9 ) along( t + 1.5, off, 0.13, 3 );
		if ( seg.kind === 'connector' ) for ( const off of [ - ROAD_W / 2 + 0.4, ROAD_W / 2 - 0.4 ] ) along( mid, off, 0.14, len );

	}

	// stop lines + crosswalks at every grid intersection
	for ( let j = 0; j < LINES; j ++ ) {

		for ( let i = 0; i < LINES; i ++ ) {

			const x = lineCoord( i ), z = lineCoord( j );
			const e = ROAD_W / 2;
			for ( const [ dx, dz ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

				// skip road ends that lead nowhere (border) unless it's a connector
				const ni = i + dx, nj = j + dz;
				const inside = ni >= 0 && ni < LINES && nj >= 0 && nj < LINES;
				const connector = ( dx === - 1 && i === 0 && ( CONNECTORS.west as readonly number[] ).includes( j ) ) || ( dx === 1 && i === LINES - 1 && ( CONNECTORS.east as readonly number[] ).includes( j ) ) || ( dz === 1 && j === LINES - 1 && ( CONNECTORS.south as readonly number[] ).includes( i ) );
				if ( ! inside && ! connector ) continue;
				// crosswalk stripes across the road, 2 m beyond the intersection box
				for ( let k = - 3; k <= 3; k ++ ) {

					const cx = x + dx * ( e + 2.2 ) + ( dz ? k * 2.1 : 0 ), cz = z + dz * ( e + 2.2 ) + ( dx ? k * 2.1 : 0 );
					paint( cx, cz, dx ? 3 : 1.2, dx ? 1.2 : 3 );

				}

				// stop line on the incoming half (right-hand traffic: arriving from +dx side means lane at -dz side…)
				const sx = x + dx * ( e + 4.2 ), sz = z + dz * ( e + 4.2 );
				if ( dx ) paint( sx, sz - dx * ROAD_W / 4, 0.45, ROAD_W / 2 - 0.6 );
				else paint( sx + dz * ROAD_W / 4, sz, ROAD_W / 2 - 0.6, 0.45 );

			}

		}

	}

	// ------------------------------------------------------------ blocks: sidewalks, plazas, parking lots
	const parkedSpots: { x: number; z: number; rot: number }[] = [];
	for ( const b of layout.blocks ) {

		const outer = b.size + SIDEWALK * 2;
		if ( b.kind === 'parking' ) {

			// low curb ring with entrances; asphalt lot with stall lines
			batch.add( 'asphalt', flatQuad( b.x, b.z, outer, outer, 0.004, 24 ) );
			for ( let row = - 1; row <= 1; row += 2 ) {

				for ( let k = - 5; k <= 5; k ++ ) {

					const x = b.x + k * 5.5, z = b.z + row * ( b.size / 2 - 7 );
					paint( x - 2.75, z, 0.14, 5.6 );
					if ( rng.chance( 0.38 ) ) parkedSpots.push( { x, z: z + row * 0.2, rot: row > 0 ? 0 : Math.PI } );

				}

			}

			for ( const [ x, z ] of [ [ - 1, - 1 ], [ 1, - 1 ], [ - 1, 1 ], [ 1, 1 ], [ 0, 0 ] ] ) lights.push( { x: b.x + x * b.size * 0.3, y: 9, z: b.z + z * b.size * 0.3, color: 0xffc070 } );
			continue;

		}

		const slab = new BoxGeometry( outer, CURB_H, outer ).translate( b.x, CURB_H / 2, b.z );
		batch.add( 'sidewalk', slab );
		collider( outer / 2, CURB_H / 2 + 1, outer / 2, b.x, CURB_H / 2 - 1, b.z );
		if ( b.kind === 'plaza' ) {

			// planters + trees + fountain
			for ( const [ dx, dz ] of [ [ - 0.3, 0.3 ], [ 0.3, - 0.3 ], [ 0, 0 ] ] ) {

				const px = b.x + dx * b.size, pz = b.z + dz * b.size;
				if ( dx === 0 ) {

					batch.add( 'concrete', new CylinderGeometry( 7, 7.4, 0.8, 24 ).translate( px, CURB_H + 0.4, pz ) );
					batch.add( 'neonCyan', new CylinderGeometry( 6.6, 6.6, 0.05, 24 ).translate( px, CURB_H + 0.82, pz ) );
					collider( 5.2, 1, 5.2, px, CURB_H + 0.5, pz );

				}

			}

		}

	}

	// ------------------------------------------------------------ buildings (instanced)
	const buildings = layout.blocks.flatMap( ( b ) => b.buildings.map( ( bd ) => ( { ...bd, block: b } ) ) );
	const facade = createFacadeMaterial();
	const boxGeo = new BoxGeometry( 1, 1, 1 ).translate( 0, 0.5, 0 );
	const count = buildings.length + buildings.filter( ( b ) => b.crownH ).length;
	const bMesh = new InstancedMesh( boxGeo, facade, count );
	bMesh.name = 'city:buildings';
	const styles = new Float32Array( count );
	const palette = [ 0x3a3f4a, 0x4a4038, 0x2e3644, 0x5a5650, 0x393d3a, 0x6b4a3a ];
	let bi = 0;
	const roofTops: Vector3[] = [];
	for ( const bd of buildings ) {

		const base = bd.block.kind === 'parking' ? 0 : CURB_H;
		_m.compose( _p.set( bd.x, base, bd.z ), _q.identity(), _s.set( bd.w, bd.h, bd.d ) );
		bMesh.setMatrixAt( bi, _m );
		bMesh.setColorAt( bi, _c.setHex( palette[ ( bd.style + bd.block.ix ) % palette.length ] ).multiplyScalar( 0.9 + rng.random() * 0.25 ) );
		styles[ bi ++ ] = bd.style + rng.random() * 0.99;
		collider( bd.w / 2, bd.h / 2, bd.d / 2, bd.x, base + bd.h / 2, bd.z, 0, 0.3 );
		if ( bd.crownH ) {

			_m.compose( _p.set( bd.x, base + bd.h, bd.z ), _q.identity(), _s.set( bd.w * 0.62, bd.crownH, bd.d * 0.62 ) );
			bMesh.setMatrixAt( bi, _m );
			bMesh.setColorAt( bi, _c.setHex( palette[ bd.style % palette.length ] ) );
			styles[ bi ++ ] = bd.style + 0.5;
			roofTops.push( new Vector3( bd.x, base + bd.h + bd.crownH, bd.z ) );

		} else if ( bd.h > 40 ) roofTops.push( new Vector3( bd.x, base + bd.h, bd.z ) );

	}

	boxGeo.setAttribute( 'aStyle', new InstancedBufferAttribute( styles, 1 ) );
	bMesh.castShadow = ! lowQ;
	bMesh.receiveShadow = ! lowQ;
	bMesh.computeBoundingSphere();
	group.add( bMesh );

	// antennas with blinking aircraft-warning lights on tall roofs
	const antennaGeo = new CylinderGeometry( 0.15, 0.25, 12, 6 ).translate( 0, 6, 0 );
	for ( const t of roofTops ) batch.add( 'trim', antennaGeo.clone().translate( t.x, t.y, t.z ) );
	const beaconMat = new MeshBasicMaterial( { color: 0xff2020 } );
	const beacons = new InstancedMesh( new SphereGeometry( 0.5, 8, 6 ), beaconMat, roofTops.length );
	roofTops.forEach( ( t, i ) => beacons.setMatrixAt( i, _m.makeTranslation( t.x, t.y + 12.3, t.z ) ) );
	group.add( beacons );

	// ------------------------------------------------------------ neon signs on street-facing facades
	const signs: { m: Matrix4; tile: number }[] = [];
	for ( const bd of buildings ) {

		if ( bd.block.kind === 'parking' && rng.chance( 0.3 ) ) continue;
		const b = bd.block;
		const faces: [ number, number ][] = [];
		if ( bd.x - bd.w / 2 < b.x - b.size / 2 + 1.5 ) faces.push( [ - 1, 0 ] );
		if ( bd.x + bd.w / 2 > b.x + b.size / 2 - 1.5 ) faces.push( [ 1, 0 ] );
		if ( bd.z - bd.d / 2 < b.z - b.size / 2 + 1.5 ) faces.push( [ 0, - 1 ] );
		if ( bd.z + bd.d / 2 > b.z + b.size / 2 - 1.5 ) faces.push( [ 0, 1 ] );
		for ( const [ nx, nz ] of faces ) {

			if ( ! rng.chance( bd.block.kind === 'lowrise' ? 0.7 : 0.5 ) ) continue;
			const tile = rng.int( 0, NEON_SIGNS.length - 1 );
			const blade = rng.chance( 0.35 ) && bd.h > 14;
			const w = blade ? rng.range( 6, 9 ) : rng.range( 5, 8.5 );
			const h = w * 96 / 256;
			const along = ( nx ? bd.d : bd.w ) * rng.range( - 0.3, 0.3 );
			const y = ( bd.block.kind === 'parking' ? 0 : CURB_H ) + ( blade ? rng.range( 8, Math.min( 22, bd.h - 4 ) ) : rng.range( 4.6, Math.min( 12, bd.h - 2 ) ) );
			const fx = bd.x + nx * ( bd.w / 2 + ( blade ? h / 2 + 0.3 : 0.12 ) ) + ( nz ? along : 0 );
			const fz = bd.z + nz * ( bd.d / 2 + ( blade ? h / 2 + 0.3 : 0.12 ) ) + ( nx ? along : 0 );
			const rot = Math.atan2( nx, nz );
			const q = new Quaternion().setFromAxisAngle( _up, rot );
			if ( blade ) q.multiply( new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), Math.PI / 2 ) ).multiply( new Quaternion().setFromAxisAngle( new Vector3( 0, 0, 1 ), Math.PI / 2 ) );
			signs.push( { m: new Matrix4().compose( new Vector3( fx, y, fz ), q, new Vector3( w, h, 1 ) ), tile } );
			const color = new Color( NEON_SIGNS[ tile ].color ).getHex();
			const roadDist = blade ? 0 : SIDEWALK + 2.5;
			streaks.push( { x: bd.x + nx * ( bd.w / 2 + roadDist + 3 ) + ( nz ? along : 0 ), z: bd.z + nz * ( bd.d / 2 + roadDist + 3 ) + ( nx ? along : 0 ), color, w: w * 0.5, len: 16 + y } );

		}

	}

	const neonMat = createNeonMaterial();
	const signGeo = new PlaneGeometry( 1, 1 );
	signGeo.setAttribute( 'aTile', new InstancedBufferAttribute( new Float32Array( signs.map( ( s ) => s.tile ) ), 1 ) );
	const signMesh = new InstancedMesh( signGeo, neonMat, signs.length );
	signs.forEach( ( s, i ) => signMesh.setMatrixAt( i, s.m ) );
	signMesh.computeBoundingSphere();
	group.add( signMesh );

	// ------------------------------------------------------------ streetlights along city streets
	for ( const seg of roadSegments() ) {

		const len = seg.b - seg.a;
		const n = Math.max( 1, Math.round( len / 34 ) );
		for ( let k = 0; k < n; k ++ ) {

			const t = seg.a + ( k + 0.5 ) * len / n;
			for ( const side of [ - 1, 1 ] ) {

				if ( ( k + ( side > 0 ? 1 : 0 ) ) % 2 ) continue; // staggered
				const off = side * ( ROAD_W / 2 + 0.7 );
				const [ x, z ] = seg.axis === 'x' ? [ t, seg.c + off ] : [ seg.c + off, t ];
				lights.push( { x, y: 8.2, z, color: 0xffb060 } );
				( lights[ lights.length - 1 ] as StaticLight & { arm?: [ number, number ] } ).arm = seg.axis === 'x' ? [ 0, - side ] : [ - side, 0 ];

			}

		}

	}

	// ------------------------------------------------------------ highway ring
	const ring = ringPath( 0, 6 );
	const ringOuter = HWY_W / 2;
	batch.add( 'asphalt', ribbon( ring, - ringOuter, ringOuter, 0.006, true ) );
	// markings: dashed lane lines, edge lines; median barrier
	const ringLine = ( o: number, w: number, dashed: boolean, key = 'paintW' ) => {

		if ( ! dashed ) {

			batch.add( key, ribbon( ring, o - w / 2, o + w / 2, 0.014, true, 1 ) );
			return;

		}

		for ( let i = 0; i < ring.length; i += 2 ) batch.add( key, ribbon( [ ring[ i ], ring[ ( i + 1 ) % ring.length ] ], o - w / 2, o + w / 2, 0.014, false, 1 ) );

	};

	for ( const s of [ - 1, 1 ] ) {

		ringLine( s * ( 1.4 + HWY_LANE ), 0.15, true );
		ringLine( s * ( 1.4 + HWY_LANE * 2 + 0.3 ), 0.16, false );
		ringLine( s * 1.25, 0.14, false, 'paintY' );

	}

	// median jersey barrier (visual + colliders) and guard rails with connector gaps
	const median = ringPath( 0, 12 );
	const connectorGaps: Vector3[] = [
		...CONNECTORS.west.map( ( i ) => new Vector3( - RING, 0, lineCoord( i ) ) ),
		...CONNECTORS.east.map( ( i ) => new Vector3( RING, 0, lineCoord( i ) ) ),
		...CONNECTORS.south.map( ( i ) => new Vector3( lineCoord( i ), 0, RING ) )
	];
	const nearGap = ( p: Vector3 ) => connectorGaps.some( ( g ) => Math.abs( g.x - p.x ) + Math.abs( g.z - p.z ) < ROAD_W / 2 + 3 );
	const barrier = ( pts: Vector3[], offset: number, height: number, thick: number, key: string, gaps: boolean ) => {

		const path = pts.map( ( p, i ) => {

			const nx = pts[ ( i + 1 ) % pts.length ], pv = pts[ ( i - 1 + pts.length ) % pts.length ];
			const t = new Vector3().subVectors( nx, pv ).setY( 0 ).normalize();
			return new Vector3( p.x - t.z * offset, 0, p.z + t.x * offset );

		} );
		for ( let i = 0; i < path.length; i ++ ) {

			const a = path[ i ], b = path[ ( i + 1 ) % path.length ];
			if ( gaps && ( nearGap( a ) || nearGap( b ) ) ) continue;
			const len = a.distanceTo( b );
			const g = new BoxGeometry( thick, height, len + 0.05 );
			g.rotateY( Math.atan2( b.x - a.x, b.z - a.z ) ).translate( ( a.x + b.x ) / 2, height / 2, ( a.z + b.z ) / 2 );
			batch.add( key, g );
			wallBetween( a, b, Math.max( height, 1.1 ), Math.max( thick, 0.5 ) );

		}

	};

	barrier( median, 0, 0.85, 0.6, 'concrete', false );
	// offsets are to the right of clockwise travel, i.e. positive = inside the ring
	barrier( median, - ringOuter - 0.2, 0.75, 0.25, 'rail', false );
	barrier( median, ringOuter + 0.2, 0.75, 0.25, 'rail', true );
	// highway lights on the median
	for ( let i = 0; i < median.length; i += 4 ) {

		const p = median[ i ];
		if ( Math.abs( p.z + RING ) < 3 && p.x > TUNNEL_X0 && p.x < TUNNEL_X1 ) continue;
		lights.push( { x: p.x, y: 11, z: p.z, color: 0xffd08a } );
		( lights[ lights.length - 1 ] as StaticLight & { double?: Vector3 } ).double = new Vector3().subVectors( median[ ( i + 1 ) % median.length ], p ).normalize();

	}

	// ------------------------------------------------------------ connectors (asphalt beyond the grid)
	for ( const seg of roadSegments().filter( ( s ) => s.kind === 'connector' ) ) {

		const len = seg.b - seg.a, mid = ( seg.a + seg.b ) / 2;
		batch.add( 'asphalt', seg.axis === 'x' ? flatQuad( mid, seg.c, len, seg.width, 0.004 ) : flatQuad( seg.c, mid, seg.width, len, 0.004 ) );

	}

	// ------------------------------------------------------------ bridges over the river
	const bridgeX = [ ...CONNECTORS.south.map( ( i ) => ( { x: lineCoord( i ), w: ROAD_W, hwy: false } ) ), { x: - RING, w: HWY_W, hwy: true }, { x: RING, w: HWY_W, hwy: true } ];
	const archMat = new MeshStandardMaterial( { color: 0x8a96a8, metalness: 0.8, roughness: 0.35 } );
	for ( const br of bridgeX ) {

		const z0 = RIVER_Z0 - 4, z1 = RIVER_Z1 + 4, zl = z1 - z0, zm = ( z0 + z1 ) / 2;
		batch.add( 'concrete', new BoxGeometry( br.w + 2, 1.6, zl ).translate( br.x, - 0.8 - 0.01, zm ) );
		collider( br.w / 2 + 1, 0.8, zl / 2, br.x, - 0.8, zm );
		for ( const s of [ - 1, 1 ] ) {

			const rx = br.x + s * ( br.w / 2 + 0.7 );
			batch.add( 'rail', new BoxGeometry( 0.35, 1.0, zl ).translate( rx, 0.5, zm ) );
			collider( 0.3, 0.8, zl / 2, rx, 0.8, zm, 0, 0.2 );
			if ( br.hwy ) {

				// steel arch with lit cables
				const pts = [];
				for ( let k = 0; k <= 12; k ++ ) {

					const t = k / 12;
					pts.push( new Vector3( rx, Math.sin( t * Math.PI ) * 14 + 0.8, z0 - 6 + t * ( zl + 12 ) ) );

				}

				const tube = new Mesh( new TubeGeometry( new CatmullRomCurve3( pts ), 24, 0.45, 6 ), archMat );
				group.add( tube );
				for ( let k = 1; k < 12; k ++ ) {

					const p = pts[ k ];
					batch.add( 'neonCyan', new BoxGeometry( 0.08, p.y - 1, 0.08 ).translate( rx, ( p.y + 1 ) / 2, p.z ) );

				}

			}

		}

		// bridge piers
		for ( const pz of [ zm - zl * 0.25, zm + zl * 0.25 ] ) batch.add( 'concrete', new BoxGeometry( br.w * 0.5, - RIVER_BED, 2.5 ).translate( br.x, RIVER_BED / 2 - 1, pz ) );

	}

	// ------------------------------------------------------------ mountain + tunnel
	const noise = new Noise( 5 );
	const mW = 1900, mZ0 = - WORLD_LIMIT, mZ1 = MOUNTAIN_Z1 + 4;
	const mGeo = new PlaneGeometry( mW, mZ1 - mZ0, 110, 30 ).rotateX( - Math.PI / 2 ).translate( 0, 0, ( mZ0 + mZ1 ) / 2 );
	const mp = mGeo.attributes.position;
	const mCol = new Float32Array( mp.count * 3 );
	for ( let i = 0; i < mp.count; i ++ ) {

		const x = mp.getX( i ), z = mp.getZ( i );
		const southEdge = 1 - Math.min( 1, Math.max( 0, ( z - ( MOUNTAIN_Z1 - 40 ) ) / 40 ) );
		const corridor = Math.abs( z + RING ) < HWY_W / 2 + 10;
		const southOfRoad = z > - RING;
		let fx = 1;
		if ( z > - RING - 40 ) fx = 1 - Math.min( 1, Math.max( 0, ( Math.abs( x ) - ( TUNNEL_X1 - 30 ) ) / 50 ) );
		const ridge = 40 + 55 * Math.min( 1, Math.max( 0, ( - RING + 60 - z ) / 120 ) );
		let h = ( ridge + noise.fbm2D( x * 0.006, z * 0.006, 4 ) * 30 ) * southEdge * fx;
		if ( southOfRoad ) h *= Math.min( 1, ( MOUNTAIN_Z1 - z ) / 30 );
		if ( corridor && Math.abs( x ) < TUNNEL_X1 - 2 ) h = Math.max( h, 11 );
		if ( corridor && Math.abs( x ) >= TUNNEL_X1 - 2 ) h = Math.min( h, 0 );
		h = Math.max( - 0.5, h );
		mp.setY( i, h );
		const k = Math.min( 1, h / 110 );
		mCol.set( [ 0.04 + k * 0.05, 0.06 + k * 0.04, 0.05 + k * 0.05 ], i * 3 );

	}

	mGeo.setAttribute( 'color', new BufferAttribute( mCol, 3 ) );
	mGeo.computeVertexNormals();
	const mountain = new Mesh( mGeo, new MeshStandardMaterial( { vertexColors: true, roughness: 1, flatShading: true } ) );
	mountain.receiveShadow = true;
	group.add( mountain );
	// retaining wall between city and mountain + ring outer side is already railed
	batch.add( 'concrete', new BoxGeometry( ( TUNNEL_X1 + 60 ) * 2, 4, 1.5 ).translate( 0, 2, MOUNTAIN_Z1 + 3 ) );
	collider( TUNNEL_X1 + 60, 3, 1, 0, 2, MOUNTAIN_Z1 + 3 );
	for ( const s of [ - 1, 1 ] ) {

		const zc = ( - RING + HWY_W / 2 + 2 + MOUNTAIN_Z1 + 3 ) / 2, zl = MOUNTAIN_Z1 + 3 - ( - RING + HWY_W / 2 + 2 );
		batch.add( 'concrete', new BoxGeometry( 1.5, 4, zl ).translate( s * ( TUNNEL_X1 + 60 ), 2, zc ) );
		collider( 1, 3, zl / 2, s * ( TUNNEL_X1 + 60 ), 2, zc );

	}
	// tunnel tube
	const tz = - RING, tw = HWY_W / 2 + 0.8, tl = TUNNEL_X1 - TUNNEL_X0, tx = ( TUNNEL_X0 + TUNNEL_X1 ) / 2;
	for ( const s of [ - 1, 1 ] ) {

		batch.add( 'tunnel', new BoxGeometry( tl, 8, 1 ).translate( tx, 4, tz + s * ( tw + 0.5 ) ) );
		collider( tl / 2, 4, 0.5, tx, 4, tz + s * ( tw + 0.5 ) );

	}

	batch.add( 'tunnelCeil', new BoxGeometry( tl, 1, tw * 2 + 2 ).translate( tx, 8.5, tz ) );
	// portals
	for ( const px of [ TUNNEL_X0, TUNNEL_X1 ] ) {

		const s = Math.sign( px );
		batch.add( 'concrete', new BoxGeometry( 3, 6, tw * 2 + 2 ).translate( px + s * 1.5, 11, tz ) );
		for ( const side of [ - 1, 1 ] ) batch.add( 'concrete', new BoxGeometry( 3, 14, 30 ).translate( px + s * 1.5, 7, tz + side * ( tw + 16 ) ) );
		batch.add( 'neonOrange', new BoxGeometry( 0.3, 0.5, tw * 2 - 2 ).translate( px + s * 3.1, 8.6, tz ) );

	}

	// tunnel ceiling lamps
	const tunnelLamps: Vector3[] = [];
	for ( let x = TUNNEL_X0 + 6; x < TUNNEL_X1; x += 12 ) for ( const s of [ - 1, 1 ] ) tunnelLamps.push( new Vector3( x, 7.6, tz + s * ( tw - 2 ) ) );
	const lampMesh = new InstancedMesh( new BoxGeometry( 3.2, 0.15, 0.5 ), new MeshBasicMaterial( { color: new Color( 0xffa040 ).multiplyScalar( 2.2 ) } ), tunnelLamps.length );
	tunnelLamps.forEach( ( p, i ) => lampMesh.setMatrixAt( i, _m.makeTranslation( p.x, p.y, p.z ) ) );
	group.add( lampMesh );
	for ( const p of tunnelLamps ) if ( ( Math.round( p.x ) / 12 ) % 2 < 1 ) streaks.push( { x: p.x, z: p.z, color: 0xff9a40, w: 1.5, len: 14 } );

	// ------------------------------------------------------------ streetlight instancing (poles, heads, pools, streaks)
	const poleGeo = mergeGeometries( [
		new CylinderGeometry( 0.12, 0.18, 8.4, 6 ).translate( 0, 4.2, 0 ),
		new BoxGeometry( 0.12, 0.12, 2.6 ).translate( 0, 8.3, 1.25 )
	].map( ( g ) => g.toNonIndexed() ) )!;
	const dblGeo = mergeGeometries( [
		new CylinderGeometry( 0.16, 0.24, 11.2, 6 ).translate( 0, 5.6, 0 ),
		new BoxGeometry( 0.12, 0.12, 5.4 ).translate( 0, 11.1, 0 )
	].map( ( g ) => g.toNonIndexed() ) )!;
	type L2 = StaticLight & { arm?: [ number, number ]; double?: Vector3 };
	const singles = ( lights as L2[] ).filter( ( l ) => ! l.double );
	const doubles = ( lights as L2[] ).filter( ( l ) => l.double );
	const poleMat = new MeshStandardMaterial( { color: 0x2b2e33, metalness: 0.6, roughness: 0.5 } );
	const poles = new InstancedMesh( poleGeo, poleMat, singles.length );
	const dPoles = new InstancedMesh( dblGeo, poleMat, doubles.length );
	const heads: Vector3[] = [];
	singles.forEach( ( l, i ) => {

		const arm = l.arm ?? [ 0, 0 ];
		const rot = Math.atan2( arm[ 0 ], arm[ 1 ] );
		poles.setMatrixAt( i, _m.compose( _p.set( l.x, l.arm ? CURB_H : 0, l.z ), _q.setFromAxisAngle( _up, rot ), _s.set( 1, 1, 1 ) ) );
		heads.push( new Vector3( l.x + arm[ 0 ] * 2.5, ( l.arm ? CURB_H : 0 ) + 8.1, l.z + arm[ 1 ] * 2.5 ) );

	} );
	doubles.forEach( ( l, i ) => {

		const t = l.double!;
		const rot = Math.atan2( - t.z, t.x ); // arm perpendicular to the road direction
		dPoles.setMatrixAt( i, _m.compose( _p.set( l.x, 0, l.z ), _q.setFromAxisAngle( _up, Math.atan2( t.x, t.z ) + Math.PI / 2 ), _s.set( 1, 1, 1 ) ) );
		for ( const s of [ - 1, 1 ] ) heads.push( new Vector3( l.x - t.z * s * 2.6, 10.9, l.z + t.x * s * 2.6 ) );
		void rot;

	} );
	poles.castShadow = dPoles.castShadow = opts.quality === 'ultra';
	group.add( poles, dPoles );
	const headMesh = new InstancedMesh( new BoxGeometry( 0.7, 0.18, 1.1 ), new MeshBasicMaterial( { color: new Color( 0xffc27a ).multiplyScalar( 2.6 ) } ), heads.length );
	heads.forEach( ( p, i ) => headMesh.setMatrixAt( i, _m.makeTranslation( p.x, p.y, p.z ) ) );
	group.add( headMesh );
	// light pools on the road under every head
	const poolMat = new MeshBasicMaterial( { map: glowTexture(), color: 0xffa45a, transparent: true, opacity: 0.32, blending: AdditiveBlending, depthWrite: false } );
	const pools = new InstancedMesh( new PlaneGeometry( 1, 1 ).rotateX( - Math.PI / 2 ), poolMat, heads.length );
	heads.forEach( ( p, i ) => pools.setMatrixAt( i, _m.compose( _p.set( p.x, 0.03 + ( i % 7 ) * 0.001, p.z ), _q.identity(), _s.set( 17, 1, 17 ) ) ) );
	pools.renderOrder = 1;
	group.add( pools );
	for ( const p of heads ) streaks.push( { x: p.x, z: p.z, color: 0xffa050, w: 1.3, len: 28 } );
	// glow halos around lamp heads (billboards are expensive; use small additive spheres)
	if ( ! lowQ ) {

		const halo = new InstancedMesh( new SphereGeometry( 1, 8, 6 ), new MeshBasicMaterial( { color: 0xff9a40, transparent: true, opacity: 0.07, blending: AdditiveBlending, depthWrite: false } ), heads.length );
		heads.forEach( ( p, i ) => halo.setMatrixAt( i, _m.compose( _p.set( p.x, p.y - 0.2, p.z ), _q.identity(), _s.set( 0.9, 0.6, 0.9 ) ) ) );
		group.add( halo );

	}

	// ------------------------------------------------------------ traffic signals
	interface Head { i: number; j: number; axis: 'x' | 'z'; lamps: number }
	const signalHeads: Head[] = [];
	const housing: Matrix4[] = [];
	const lampPos: Matrix4[] = [];
	const mastGeo = mergeGeometries( [
		new CylinderGeometry( 0.14, 0.18, 6.2, 6 ).translate( 0, 3.1, 0 ),
		new BoxGeometry( 0.12, 0.12, 6.4 ).translate( 0, 6.0, - 3.1 )
	].map( ( g ) => g.toNonIndexed() ) )!;
	const masts: Matrix4[] = [];
	for ( let j = 0; j < LINES; j ++ ) {

		for ( let i = 0; i < LINES; i ++ ) {

			if ( ! hasLights( i, j ) ) continue;
			const cx = lineCoord( i ), cz = lineCoord( j );
			for ( const [ dx, dz ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

				// approach travelling (dx, dz) arrives from -d side; skip approaches from outside the grid
				const fi = i - dx, fj = j - dz;
				if ( fi < 0 || fi >= LINES || fj < 0 || fj >= LINES ) continue;
				const rx = - dz, rz = dx; // right-hand side of travel
				const e = ROAD_W / 2 + 1.2;
				const px = cx - dx * e + rx * e, pz = cz - dz * e + rz * e;
				const rot = Math.atan2( rx, rz ); // local +Z points to the right side → arm (−Z) over the lanes
				masts.push( new Matrix4().compose( new Vector3( px, CURB_H, pz ), new Quaternion().setFromAxisAngle( _up, rot ), new Vector3( 1, 1, 1 ) ) );
				const hx = px - rx * 5.2, hz = pz - rz * 5.2;
				const faceRot = Math.atan2( - dx, - dz );
				housing.push( new Matrix4().compose( new Vector3( hx, 5.55, hz ), new Quaternion().setFromAxisAngle( _up, faceRot ), new Vector3( 1, 1, 1 ) ) );
				for ( let k = 0; k < 3; k ++ ) lampPos.push( new Matrix4().makeTranslation( hx - dx * 0.2, 5.95 - k * 0.4, hz - dz * 0.2 ) );
				signalHeads.push( { i, j, axis: dx ? 'x' : 'z', lamps: lampPos.length - 3 } );

			}

		}

	}

	const mastMesh = new InstancedMesh( mastGeo, poleMat, masts.length );
	masts.forEach( ( m, i ) => mastMesh.setMatrixAt( i, m ) );
	const housingMesh = new InstancedMesh( new BoxGeometry( 0.5, 1.35, 0.35 ), new MeshStandardMaterial( { color: 0x15171a, roughness: 0.6 } ), housing.length );
	housing.forEach( ( m, i ) => housingMesh.setMatrixAt( i, m ) );
	const lampMat = new MeshBasicMaterial( { color: 0xffffff } );
	const lamps = new InstancedMesh( new SphereGeometry( 0.15, 8, 6 ), lampMat, lampPos.length );
	lampPos.forEach( ( m, i ) => lamps.setMatrixAt( i, m ) );
	lamps.instanceMatrix.setUsage( DynamicDrawUsage );
	group.add( mastMesh, housingMesh, lamps );
	const LAMP_ON = [ new Color( 3, 0.15, 0.1 ), new Color( 3, 1.9, 0.2 ), new Color( 0.2, 3, 0.9 ) ];
	const LAMP_OFF = [ new Color( 0.12, 0.02, 0.02 ), new Color( 0.12, 0.08, 0.02 ), new Color( 0.02, 0.1, 0.05 ) ];
	const setSignals = ( t: number ) => {

		for ( const h of signalHeads ) {

			const s: Signal = signalAt( h.i, h.j, h.axis, t );
			const on = s === 'red' ? 0 : s === 'yellow' ? 1 : 2;
			for ( let k = 0; k < 3; k ++ ) lamps.setColorAt( h.lamps + k, k === on ? LAMP_ON[ k ] : LAMP_OFF[ k ] );

		}

		lamps.instanceColor!.needsUpdate = true;

	};

	setSignals( 0 );

	// ------------------------------------------------------------ parked cars (instanced, static colliders)
	const parkedBySpec = CARS.map( () => [] as { x: number; z: number; rot: number }[] );
	parkedSpots.forEach( ( s, i ) => parkedBySpec[ i % CARS.length ].push( s ) );
	const pmats = trafficMaterials();
	const parkColors = [ 0x8a8f99, 0x1d2a44, 0x5c1616, 0xd8d8d8, 0x202020, 0x2f4a3a ];
	parkedBySpec.forEach( ( spots, k ) => {

		if ( ! spots.length ) return;
		const spec = CARS[ k ];
		const geo = buildTrafficGeometry( spec );
		const bodyMesh = new InstancedMesh( geo.body, pmats.body, spots.length );
		spots.forEach( ( s, i ) => {

			bodyMesh.setMatrixAt( i, _m.compose( _p.set( s.x, 0, s.z ), _q.setFromAxisAngle( _up, s.rot ), _s.set( 1, 1, 1 ) ) );
			bodyMesh.setColorAt( i, _c.setHex( parkColors[ ( i + k ) % parkColors.length ] ) );
			collider( spec.body.width / 2, spec.body.height * 0.35, spec.body.length / 2, s.x, spec.body.height * 0.35, s.z, s.rot, 0.4 );

		} );
		bodyMesh.castShadow = ! lowQ;
		group.add( bodyMesh );

	} );

	// ------------------------------------------------------------ trees (lowrise blocks + plaza + between city and ring)
	const trees: Vector3[] = [];
	for ( const b of layout.blocks ) {

		if ( b.kind !== 'lowrise' && b.kind !== 'plaza' ) continue;
		for ( let k = 0; k < 6; k ++ ) {

			const side = k % 4;
			const t = rng.range( - 0.42, 0.42 ) * b.size;
			const e = b.size / 2 + SIDEWALK * 0.55;
			const [ x, z ] = side === 0 ? [ b.x + t, b.z - e ] : side === 1 ? [ b.x + t, b.z + e ] : side === 2 ? [ b.x - e, b.z + t ] : [ b.x + e, b.z + t ];
			trees.push( new Vector3( x, CURB_H, z ) );

		}

	}

	for ( let k = 0; k < ( lowQ ? 120 : 260 ); k ++ ) {

		const x = rng.range( - RING + 40, RING - 40 ), z = rng.range( - RING + 70, RING - 40 );
		if ( Math.abs( x ) < cityHalf + 12 && Math.abs( z ) < cityHalf + 12 ) continue;
		if ( z > RIVER_Z0 - 10 && z < RIVER_Z1 + 10 ) continue;
		if ( connectorGaps.some( ( g ) => ( Math.abs( g.x ) === RING ? Math.abs( z - g.z ) < 16 : Math.abs( x - g.x ) < 16 ) ) ) continue;
		trees.push( new Vector3( x, 0, z ) );

	}

	const trunk = new InstancedMesh( new CylinderGeometry( 0.15, 0.22, 2.4, 5 ).translate( 0, 1.2, 0 ), new MeshStandardMaterial( { color: 0x2a2018, roughness: 1 } ), trees.length );
	const crown = new InstancedMesh( new ConeGeometry( 1.8, 5, 7 ).translate( 0, 4.6, 0 ), new MeshStandardMaterial( { color: 0x0f2418, roughness: 0.9 } ), trees.length );
	trees.forEach( ( t, i ) => {

		const sc = 0.8 + rng.random() * 0.6;
		_m.compose( t, _q.setFromAxisAngle( _up, rng.random() * 6 ), _s.set( sc, sc, sc ) );
		trunk.setMatrixAt( i, _m );
		crown.setMatrixAt( i, _m );
		collider( 0.3, 1.5, 0.3, t.x, t.y + 1.5, t.z, 0, 0.3 );

	} );
	crown.castShadow = ! lowQ;
	group.add( trunk, crown );

	// ------------------------------------------------------------ reflection streaks (wet road)
	const streakMat = createStreakMaterial();
	const streakGeo = new PlaneGeometry( 1, 1 ).translate( 0, 0.5, 0 );
	const sCol = new Float32Array( streaks.length * 3 ), sSize = new Float32Array( streaks.length * 2 );
	streaks.forEach( ( s, i ) => {

		_c.setHex( s.color );
		sCol.set( [ _c.r * 0.55, _c.g * 0.55, _c.b * 0.55 ], i * 3 );
		sSize.set( [ s.w, s.len ], i * 2 );

	} );
	streakGeo.setAttribute( 'aColor', new InstancedBufferAttribute( sCol, 3 ) );
	streakGeo.setAttribute( 'aSize', new InstancedBufferAttribute( sSize, 2 ) );
	const streakMesh = new InstancedMesh( streakGeo, streakMat, streaks.length );
	streaks.forEach( ( s, i ) => streakMesh.setMatrixAt( i, _m.makeTranslation( s.x, 0.035, s.z ) ) );
	streakMesh.frustumCulled = false;
	streakMesh.renderOrder = 1;
	group.add( streakMesh );

	// ------------------------------------------------------------ merge static batches
	const asphalt = createAsphaltMaterial( 1 );
	const neon = ( hex: number, k = 2.2 ) => new MeshBasicMaterial( { color: new Color( hex ).multiplyScalar( k ) } );
	batch.build( {
		ground: groundMat,
		asphalt,
		sidewalk: createSidewalkMaterial(),
		concrete: new MeshStandardMaterial( { color: 0x4a4d52, roughness: 0.85 } ),
		rail: new MeshStandardMaterial( { color: 0x8c939c, metalness: 0.7, roughness: 0.4 } ),
		trim: new MeshStandardMaterial( { color: 0x1a1c20, metalness: 0.5, roughness: 0.5 } ),
		tunnel: new MeshStandardMaterial( { color: 0x6a6258, roughness: 0.7 } ),
		tunnelCeil: new MeshStandardMaterial( { color: 0x2a2826, roughness: 0.9 } ),
		paintW: new MeshStandardMaterial( { color: 0xb8bcc4, roughness: 0.5 } ),
		paintY: new MeshStandardMaterial( { color: 0xd7a83a, roughness: 0.5 } ),
		neonCyan: neon( 0x2ee6ff ),
		neonOrange: neon( 0xff8a2a )
	}, group, { receive: [ 'asphalt', 'sidewalk', 'ground', 'concrete', 'tunnel', 'paintW', 'paintY' ], cast: lowQ ? [] : [ 'concrete', 'rail', 'tunnel' ] } );

	const sky = createSkyDome( 1600 );
	group.add( sky );

	// ------------------------------------------------------------ map canvas (minimap + pause map)
	const mapCanvas = document.createElement( 'canvas' );
	const MAP = 1024, mapScale = MAP / ( WORLD_LIMIT * 2 );
	mapCanvas.width = mapCanvas.height = MAP;
	{

		const g = mapCanvas.getContext( '2d' )!;
		const X = ( x: number ) => ( x + WORLD_LIMIT ) * mapScale;
		g.fillStyle = '#0a0d14';
		g.fillRect( 0, 0, MAP, MAP );
		// mountain
		g.fillStyle = '#121a16';
		g.fillRect( 0, 0, MAP, X( MOUNTAIN_Z1 ) );
		// river
		g.fillStyle = '#0b2440';
		g.fillRect( 0, X( RIVER_Z0 ), MAP, ( RIVER_Z1 - RIVER_Z0 ) * mapScale );
		// blocks
		for ( const b of layout.blocks ) {

			g.fillStyle = b.kind === 'parking' ? '#1d2230' : b.kind === 'downtown' ? '#26203a' : '#1a1c26';
			const s = ( b.size + SIDEWALK * 2 ) * mapScale;
			g.fillRect( X( b.x ) - s / 2, X( b.z ) - s / 2, s, s );

		}

		g.strokeStyle = '#5d6577';
		g.lineWidth = ROAD_W * mapScale * 0.8;
		g.lineCap = 'square';
		for ( const seg of roadSegments() ) {

			g.beginPath();
			if ( seg.axis === 'x' ) {

				g.moveTo( X( seg.a ), X( seg.c ) );
				g.lineTo( X( seg.b ), X( seg.c ) );

			} else {

				g.moveTo( X( seg.c ), X( seg.a ) );
				g.lineTo( X( seg.c ), X( seg.b ) );

			}

			g.stroke();

		}

		g.strokeStyle = '#8b7bd6';
		g.lineWidth = HWY_W * mapScale * 0.8;
		g.beginPath();
		ring.forEach( ( p, i ) => ( i ? g.lineTo( X( p.x ), X( p.z ) ) : g.moveTo( X( p.x ), X( p.z ) ) ) );
		g.closePath();
		g.stroke();
		// tunnel
		g.strokeStyle = 'rgba(0,0,0,.45)';
		g.setLineDash( [ 6, 6 ] );
		g.beginPath();
		g.moveTo( X( TUNNEL_X0 ), X( - RING ) );
		g.lineTo( X( TUNNEL_X1 ), X( - RING ) );
		g.stroke();
		g.setLineDash( [] );

	}

	const drawMap = ( ctx: CanvasRenderingContext2D, toScreen: ( x: number, z: number ) => [ number, number ] ) => {

		// derive the affine transform world→screen from three points
		const [ ox, oy ] = toScreen( 0, 0 ), [ ax, ay ] = toScreen( 1, 0 ), [ bx, by ] = toScreen( 0, 1 );
		ctx.save();
		ctx.setTransform( ax - ox, ay - oy, bx - ox, by - oy, ox, oy );
		ctx.drawImage( mapCanvas, - WORLD_LIMIT, - WORLD_LIMIT, WORLD_LIMIT * 2, WORLD_LIMIT * 2 );
		ctx.restore();

	};

	let lastSignalT = - 1;
	let wet = 1;
	return {
		group, layout, mapCanvas, drawMap, waterY: WATER_Y,
		update( time: number, cameraPos: Vector3 ) {

			if ( Math.abs( time - lastSignalT ) > 0.15 ) {

				setSignals( time );
				lastSignalT = time;

			}

			beaconMat.color.setRGB( Math.sin( time * 3 ) > 0.6 ? 3 : 0.15, 0.02, 0.02 );
			sky.position.copy( cameraPos );

		},
		setWet( amount: number ) {

			wet = amount;
			streakMat.uniforms.uStrength.value = amount;
			streakMesh.visible = amount > 0.01;
			asphalt.roughness = 1 - wet * 0.35;

		},
		setDetail( level: number ) {

			pools.visible = level > 0;

		}
	};

}

/** Pitch / block constants re-exported for convenience. */
export { PITCH };

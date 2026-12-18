/**
 * Demo world: seeded island terrain + Rapier heightfield, instanced vegetation with wind,
 * physics props, water, a force-field portal, a campfire and collectible crystals.
 */
import {
	BoxGeometry, CircleGeometry, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group, Mesh,
	MeshStandardMaterial, OctahedronGeometry, PointLight, SphereGeometry, TorusGeometry, Vector3,
	type BufferGeometry, type Scene
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Terrain, createInstances, scatterPoints } from '@gtk/world';
import type { PhysicsWorld } from '@gtk/physics';
import { addWindSway, createForceFieldMaterial, createWaterMaterial, type ParticleSystem } from '@gtk/effects';
import { floatBob, spin } from '@gtk/animation';

export const WORLD_SEED = 'toolkit-demo';
export const WATER_LEVEL = 0;
export const CAMP = new Vector3( 0, 3, 0 );
export const SPAWN = new Vector3( 0, 3, 6 );
export const PORTAL_POS = new Vector3( - 13, 3, - 9 );
export const CAMPFIRE_POS = new Vector3( 3.5, 3, - 2 );

/** Same layout as the reference server's demo items (`server/index.ts`). */
export function crystalLayout(): { id: string; x: number; z: number }[] {

	return Array.from( { length: 8 }, ( _, i ) => {

		const a = ( i / 8 ) * Math.PI * 2;
		return { id: `crystal-${i}`, x: Math.cos( a ) * 14, z: Math.sin( a ) * 14 };

	} );

}

export interface Crystal {
	id: string;
	mesh: Mesh;
	available: boolean;
}

export interface DemoWorld {
	terrain: Terrain;
	/** Static geometry for navmesh generation (terrain + tree trunks + rocks + ramp). */
	navSources: Mesh[];
	crystals: Crystal[];
	portal: Group;
	campfireLight: PointLight;
	heightAt: ( x: number, z: number ) => number;
}

export function buildWorld( scene: Scene, physics: PhysicsWorld, particles: ParticleSystem, detail = 1 ): DemoWorld {

	// ------------------------------------------------------------ terrain
	const terrain = new Terrain( {
		size: 180, segments: 144, seed: WORLD_SEED, heightScale: 24, baseHeight: 2, island: true,
		flatten: [
			{ x: CAMP.x, z: CAMP.z, radius: 18, height: CAMP.y, falloff: 14 },
			{ x: PORTAL_POS.x, z: PORTAL_POS.z, radius: 4, height: PORTAL_POS.y, falloff: 6 }
		]
	} );
	scene.add( terrain.mesh );
	physics.addBody( null, { type: 'fixed', shape: terrain.heightfieldShape(), friction: 0.9 } );
	const heightAt = ( x: number, z: number ) => terrain.getHeightAt( x, z );
	for ( const p of [ SPAWN, PORTAL_POS, CAMPFIRE_POS ] ) p.y = heightAt( p.x, p.z );

	// ------------------------------------------------------------ water
	const water = new Mesh( new CircleGeometry( 400, 64 ).rotateX( - Math.PI / 2 ), createWaterMaterial( { waveHeight: 0.12 } ) );
	water.position.y = WATER_LEVEL;
	water.name = 'water';
	scene.add( water );

	// ------------------------------------------------------------ vegetation (instanced, wind)
	const navExtra: BufferGeometry[] = [];
	const exclude = [ { x: CAMP.x, z: CAMP.z, radius: 16 }, { x: PORTAL_POS.x, z: PORTAL_POS.z, radius: 6 } ];
	const treePts = scatterPoints( {
		size: 170, minDistance: 5.5 / Math.sqrt( detail ), seed: `${WORLD_SEED}-trees`,
		heightAt, slopeAt: ( x, z ) => terrain.getSlopeAt( x, z ), minHeight: WATER_LEVEL + 1.2, maxSlope: 0.6, exclude, maxCount: Math.round( 260 * detail )
	} );
	const trunkGeo = new CylinderGeometry( 0.18, 0.28, 2.2, 6 ).translate( 0, 1.1, 0 );
	const leafGeo = mergeGeometries( [
		new ConeGeometry( 1.5, 2.6, 7 ).translate( 0, 3.0, 0 ),
		new ConeGeometry( 1.1, 2.0, 7 ).translate( 0, 4.2, 0 )
	] );
	const leafMat = addWindSway( new MeshStandardMaterial( { color: 0x2f7a3a, roughness: 0.9, flatShading: true } ), { strength: 0.18, height: 5 } );
	const instOpts = { seed: `${WORLD_SEED}-tree-xf`, scale: [ 0.8, 1.35 ] as [ number, number ], randomYaw: true, castShadow: true, sink: 0.15 };
	scene.add( createInstances( trunkGeo, new MeshStandardMaterial( { color: 0x6b4a2f, roughness: 1 } ), treePts, instOpts ) );
	scene.add( createInstances( leafGeo, leafMat, treePts, instOpts ) );
	for ( const p of treePts ) {

		physics.addBody( null, { type: 'fixed', shape: { type: 'cylinder', halfHeight: 1.5, radius: 0.3 }, position: new Vector3( p.x, p.y + 1.3, p.z ) } );
		navExtra.push( new BoxGeometry( 0.7, 3, 0.7 ).translate( p.x, p.y + 1.5, p.z ) );

	}

	const rockPts = scatterPoints( { size: 160, minDistance: 9, seed: `${WORLD_SEED}-rocks`, heightAt, minHeight: WATER_LEVEL - 0.5, exclude, maxCount: Math.round( 70 * detail ) } );
	scene.add( createInstances( new DodecahedronGeometry( 0.9, 0 ), new MeshStandardMaterial( { color: 0x8a8578, roughness: 1, flatShading: true } ), rockPts, { seed: `${WORLD_SEED}-rock-xf`, scale: [ 0.7, 1.6 ], randomYaw: true, castShadow: true, sink: 0.35 } ) );
	for ( const p of rockPts ) {

		physics.addBody( null, { type: 'fixed', shape: { type: 'sphere', radius: 0.85 }, position: new Vector3( p.x, p.y + 0.2, p.z ) } );
		navExtra.push( new BoxGeometry( 1.6, 1.6, 1.6 ).translate( p.x, p.y + 0.4, p.z ) );

	}

	// ------------------------------------------------------------ physics playground near camp
	const crateMat = new MeshStandardMaterial( { color: 0xc8954f, roughness: 0.8 } );
	const crateGeo = new BoxGeometry( 0.9, 0.9, 0.9 );
	for ( let i = 0; i < 10; i ++ ) {

		const crate = new Mesh( crateGeo, crateMat );
		crate.name = 'crate';
		crate.castShadow = crate.receiveShadow = true;
		const row = i < 4 ? 0 : i < 7 ? 1 : i < 9 ? 2 : 3;
		const col = i < 4 ? i : i < 7 ? i - 4 : i < 9 ? i - 7 : 0;
		const base = new Vector3( 8 + col * 0.95 + row * 0.47, 0, 6 );
		crate.position.set( base.x, heightAt( base.x, base.z ) + 0.46 + row * 0.92, base.z );
		scene.add( crate );
		physics.addMesh( crate, { shape: 'box', density: 0.6, friction: 0.7, userData: { kind: 'crate' } } );

	}

	const ramp = new Mesh( new BoxGeometry( 3, 0.3, 7 ), new MeshStandardMaterial( { color: 0x7d8597, roughness: 0.7 } ) );
	ramp.position.set( - 7, CAMP.y + 0.9, 7 );
	ramp.quaternion.setFromAxisAngle( new Vector3( 1, 0, 0 ), - 0.26 );
	ramp.castShadow = ramp.receiveShadow = true;
	scene.add( ramp );
	physics.addBody( ramp, { type: 'fixed', shape: { type: 'box', halfExtents: [ 1.5, 0.15, 3.5 ] }, position: ramp.position, rotation: ramp.quaternion } );
	const platform = new Mesh( new BoxGeometry( 3, 1.8, 3 ), ramp.material );
	platform.position.set( - 7, CAMP.y + 0.9, 1.9 );
	platform.castShadow = platform.receiveShadow = true;
	scene.add( platform );
	physics.addBody( platform, { type: 'fixed', shape: { type: 'box', halfExtents: [ 1.5, 0.9, 1.5 ] }, position: platform.position } );
	ramp.updateMatrixWorld(); platform.updateMatrixWorld();
	navExtra.push( ramp.geometry.clone().applyMatrix4( ramp.matrixWorld ), platform.geometry.clone().applyMatrix4( platform.matrixWorld ) );

	// ------------------------------------------------------------ campfire
	const fire = new Group();
	fire.position.copy( CAMPFIRE_POS );
	const logMat = new MeshStandardMaterial( { color: 0x4a2e1a, roughness: 1 } );
	for ( let i = 0; i < 4; i ++ ) {

		const log = new Mesh( new CylinderGeometry( 0.09, 0.09, 1.0, 6 ), logMat );
		log.rotation.set( Math.PI / 2 - 0.35, i * Math.PI / 2, 0, 'YXZ' );
		log.position.set( Math.sin( i * Math.PI / 2 ) * 0.2, 0.18, Math.cos( i * Math.PI / 2 ) * 0.2 );
		log.castShadow = true;
		fire.add( log );

	}

	for ( let i = 0; i < 9; i ++ ) {

		const stone = new Mesh( new DodecahedronGeometry( 0.15, 0 ), new MeshStandardMaterial( { color: 0x777777, flatShading: true } ) );
		const a = i / 9 * Math.PI * 2;
		stone.position.set( Math.cos( a ) * 0.65, 0.08, Math.sin( a ) * 0.65 );
		fire.add( stone );

	}

	const campfireLight = new PointLight( 0xff8a3d, 18, 14, 1.6 );
	campfireLight.position.set( 0, 1, 0 );
	fire.add( campfireLight );
	scene.add( fire );
	particles.create( 'fire' ).origin.copy( CAMPFIRE_POS ).add( new Vector3( 0, 0.15, 0 ) );
	particles.create( 'smoke' ).origin.copy( CAMPFIRE_POS ).add( new Vector3( 0, 1.2, 0 ) );
	physics.addBody( null, { type: 'fixed', shape: { type: 'cylinder', halfHeight: 0.25, radius: 0.7 }, position: CAMPFIRE_POS.clone().setY( CAMPFIRE_POS.y + 0.25 ) } );

	// ------------------------------------------------------------ portal (shader showcase)
	const portal = new Group();
	portal.name = 'portal';
	portal.position.copy( PORTAL_POS );
	const ring = new Mesh( new TorusGeometry( 1.6, 0.18, 12, 48 ), new MeshStandardMaterial( { color: 0x3b3f5c, metalness: 0.6, roughness: 0.35, emissive: 0x4b2dbb, emissiveIntensity: 0.6 } ) );
	ring.position.y = 2;
	ring.castShadow = true;
	const field = new Mesh( new SphereGeometry( 1.45, 32, 24 ), createForceFieldMaterial( { color: 0x8a6bff } ) );
	field.position.y = 2;
	field.scale.z = 0.12;
	portal.add( ring, field );
	scene.add( portal );
	particles.create( 'magic', { shape: { type: 'disc', radius: 1.4 } } ).origin.copy( PORTAL_POS ).add( new Vector3( 0, 0.2, 0 ) );
	physics.addBody( null, { type: 'fixed', shape: { type: 'box', halfExtents: [ 1.8, 2, 0.3 ] }, position: PORTAL_POS.clone().setY( PORTAL_POS.y + 2 ) } );

	// ------------------------------------------------------------ crystals
	const crystalGeo = new OctahedronGeometry( 0.35, 0 );
	const crystals: Crystal[] = crystalLayout().map( ( c ) => {

		const mat = new MeshStandardMaterial( { color: 0x5ff3ff, emissive: 0x1ac8ff, emissiveIntensity: 1.6, roughness: 0.2, metalness: 0.1 } );
		const mesh = new Mesh( crystalGeo, mat );
		mesh.name = c.id;
		mesh.castShadow = true;
		mesh.scale.set( 1, 1.6, 1 );
		const holder = new Group();
		holder.position.set( c.x, heightAt( c.x, c.z ) + 0.9, c.z );
		holder.add( mesh );
		scene.add( holder );
		floatBob( mesh, 0.18, 1.3 + Math.random() * 0.4 );
		spin( mesh, 0.8 );
		return { id: c.id, mesh, available: true };

	} );

	// ------------------------------------------------------------ navmesh sources
	const navGeo = mergeGeometries( navExtra.map( ( g ) => g.index ? g.toNonIndexed() : g ) );
	const navMesh = new Mesh( navGeo );
	navMesh.updateMatrixWorld();
	terrain.mesh.updateMatrixWorld();

	return { terrain, navSources: [ terrain.mesh, navMesh ], crystals, portal, campfireLight, heightAt };

}

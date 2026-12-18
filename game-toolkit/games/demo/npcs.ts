/**
 * NPCs: two robot guards (patrol → chase → attack → search) that path-find on the Recast
 * navmesh and check line of sight with Rapier rays, plus skittish critters that flee.
 */
import { Color, Mesh, MeshStandardMaterial, SphereGeometry, Vector3, type Material, type Object3D, type Scene } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { AIManager, NPC, createCritterBrain, createGuardBrain } from '@gtk/ai';
import type { NavigationSystem } from '@gtk/navigation';
import type { PhysicsWorld } from '@gtk/physics';
import type { AnimationSystem, CharacterAnimator } from '@gtk/animation';
import type { AudioManager } from '@gtk/audio';
import { CAMP } from './world.ts';
import { createRobot, type Player } from './player.ts';

export interface Guard {
	npc: NPC;
	animator: CharacterAnimator;
}

export interface NPCDeps {
	scene: Scene;
	ai: AIManager;
	nav: NavigationSystem;
	physics: PhysicsWorld;
	animation: AnimationSystem;
	audio: AudioManager;
	gltf: GLTF;
	player: Player;
	heightAt: ( x: number, z: number ) => number;
}

export function spawnNPCs( deps: NPCDeps ): { guards: Guard[]; critters: NPC[] } {

	const { nav, physics, player, heightAt } = deps;
	const pathfinder = ( a: Vector3, b: Vector3 ) => nav.findPath( a, b );
	// Rapier ray from NPC eyes to the player's chest; the player capsule itself is excluded.
	const lineOfSight = ( from: Vector3, to: Vector3 ) => {

		const dir = to.clone().sub( from );
		const dist = dir.length();
		dir.divideScalar( dist || 1 );
		const hit = physics.raycast( from, dir, dist, { excludeBody: player.body.body } );
		return ! hit || hit.distance >= dist - 0.3;

	};

	const target = { get position() { return player.health.dead ? FAR : player.position; } };
	const routes = [
		[ new Vector3( 12, 0, 10 ), new Vector3( - 10, 0, 12 ), new Vector3( - 14, 0, - 4 ) ],
		[ new Vector3( 14, 0, - 10 ), new Vector3( 2, 0, - 16 ), new Vector3( 16, 0, 2 ) ]
	];

	const guards: Guard[] = routes.map( ( route, i ) => {

		const robot = createRobot( deps.gltf, 1.9 );
		tint( robot.root, i === 0 ? 0xff5a5a : 0xffb03a );
		deps.scene.add( robot.root );
		deps.animation.add( robot.animator );
		const waypoints = route.map( ( p ) => nav.closestPoint( p.setY( heightAt( p.x, p.z ) ) ) ?? p );
		const npc = new NPC( {
			name: `guard-${i}`, object: robot.root, position: waypoints[ 0 ], maxSpeed: 2,
			viewDistance: 16, fieldOfView: Math.PI * 0.6, groundHeight: heightAt, pathfinder, lineOfSight
		} );
		npc.blackboard.walkSpeed = 1.8;
		npc.blackboard.runSpeed = 4.6;
		npc.target = target;
		createGuardBrain( npc, {
			waypoints, attackRange: 1.7,
			onAttack: () => {

				robot.animator.play( 'punch', { loop: false, fade: 0.08, timeScale: 1.3 } );
				deps.audio.play( 'hit', { volume: 0.4, position: npc.getPosition() } );
				player.health.damage( 12, npc );

			}
		} );
		npc.events.on( 'state', ( { to } ) => {

			if ( to === 'chase' ) deps.audio.play( 'alert', { volume: 0.4, position: npc.getPosition() } );

		} );
		deps.ai.add( npc );
		return { npc, animator: robot.animator };

	} );

	const critterGeo = new SphereGeometry( 0.28, 16, 12 );
	const critters = Array.from( { length: 4 }, ( _, i ) => {

		const body = new Mesh( critterGeo, new MeshStandardMaterial( { color: new Color().setHSL( 0.25 + i * 0.12, 0.6, 0.55 ), roughness: 0.6 } ) );
		body.scale.set( 1, 0.75, 1.25 );
		body.castShadow = true;
		deps.scene.add( body );
		const a = i * 1.7;
		const start = new Vector3( CAMP.x + Math.cos( a ) * 9, 0, CAMP.z + Math.sin( a ) * 9 );
		start.y = heightAt( start.x, start.z );
		const npc = new NPC( { name: `critter-${i}`, object: body, position: start, maxSpeed: 3.2, groundHeight: heightAt, viewDistance: 9, fieldOfView: Math.PI * 2 } );
		npc.target = target;
		createCritterBrain( npc );
		deps.ai.add( npc );
		return npc;

	} );

	return { guards, critters };

}

const FAR = new Vector3( 1e5, 0, 1e5 );

/** Per frame: map NPC speed to locomotion animation. */
export function updateGuardAnimations( guards: Guard[] ): void {

	for ( const g of guards ) g.animator.setSpeed( Math.min( 1, g.npc.getSpeed() / 4.6 ) );

}

function tint( root: Object3D, color: number ): void {

	root.traverse( ( o ) => {

		const m = ( o as Mesh ).material as Material & { color?: Color } | undefined;
		if ( ( o as Mesh ).isMesh && m?.color ) {

			const c = m.clone() as Material & { color: Color };
			c.color.lerp( new Color( color ), 0.55 );
			( o as Mesh ).material = c;

		}

	} );

}

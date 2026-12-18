/**
 * Player: Rapier character body driven by third- and first-person controllers that share one
 * motor, an animated glTF robot, both camera modes, health and feedback (audio, particles, shake).
 */
import { Box3, Vector3, type Object3D } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { Game } from '@gtk/core';
import type { InputManager } from '@gtk/input';
import { CharacterBody, type PhysicsWorld } from '@gtk/physics';
import { FirstPersonController, ThirdPersonController, type CharacterController } from '@gtk/movement';
import { CameraDirector, FirstPersonCamera, ThirdPersonCamera } from '@gtk/camera';
import { CharacterAnimator, type AnimationSystem } from '@gtk/animation';
import { Health } from '@gtk/gameplay';
import type { AudioManager } from '@gtk/audio';
import type { ParticleSystem } from '@gtk/effects';
import { enableShadows } from '@gtk/perf';

export const ROBOT_ALIASES = { idle: 'Idle', walk: 'Walking', run: 'Running', jump: 'Jump', punch: 'Punch', wave: 'Wave', death: 'Death', dance: 'Dance' };

/** Clone the robot glTF scaled to `height` meters, with shadows and an animator. */
export function createRobot( gltf: GLTF, height = 1.8 ): { root: Object3D; animator: CharacterAnimator } {

	const model = cloneSkinned( gltf.scene );
	model.updateMatrixWorld( true ); // bones must be up to date before measuring a skinned clone
	const size = new Box3().setFromObject( model ).getSize( new Vector3() );
	model.scale.setScalar( height / size.y );
	enableShadows( model, true, false );
	const animator = new CharacterAnimator( model, gltf.animations, { aliases: ROBOT_ALIASES } );
	animator.setLocomotion( { idle: 'idle', walk: 'walk', run: 'run', walkAt: 0.5 } );
	return { root: model, animator };

}

export interface PlayerDeps {
	game: Game;
	input: InputManager;
	physics: PhysicsWorld;
	director: CameraDirector;
	animation: AnimationSystem;
	audio: AudioManager;
	particles: ParticleSystem;
	gltf: GLTF;
	spawn: Vector3;
}

export class Player {

	readonly body: CharacterBody;
	readonly model: Object3D;
	readonly animator: CharacterAnimator;
	readonly third: ThirdPersonController;
	readonly first: FirstPersonController;
	readonly thirdCam: ThirdPersonCamera;
	readonly firstCam: FirstPersonCamera;
	readonly health = new Health( 100, { invulnerability: 0.6, regenRate: 4, regenDelay: 5 } );
	view: 'third' | 'first' = 'third';
	readonly spawn: Vector3;
	private deps: PlayerDeps;
	private head = new Vector3();
	private attackCooldown = 0;

	constructor( deps: PlayerDeps ) {

		this.deps = deps;
		this.spawn = deps.spawn.clone();
		const { physics, input, director, game } = deps;

		this.body = new CharacterBody( physics, { position: this.spawn.clone().add( new Vector3( 0, 0.1, 0 ) ), radius: 0.35, height: 1.8, crouchHeight: 1.1, userData: { kind: 'player' } } );
		const robot = createRobot( deps.gltf, 1.8 );
		this.model = robot.root;
		this.animator = robot.animator;
		game.scene.add( this.model );
		deps.animation.add( this.animator );

		const collision = ( origin: Vector3, dir: Vector3, max: number ) => physics.raycast( origin, dir, max, { excludeBody: this.body.body } )?.distance ?? null;
		this.thirdCam = new ThirdPersonCamera( {
			target: () => this.head.copy( this.body.position ).setY( this.body.position.y + 1.45 ),
			look: input, distance: 5.5, minDistance: 2, maxDistance: 10, shoulder: 0.45, collision
		} );
		this.firstCam = new FirstPersonCamera( { eye: () => this.first.eyePosition, look: input, fov: 75 } );
		director.add( this.thirdCam ).add( this.firstCam );

		const common = { input, motor: this.body, walkSpeed: 3.2, runSpeed: 6.5, crouchSpeed: 1.8, jumpSpeed: 7.5 };
		this.third = new ThirdPersonController( { ...common, model: this.model, yaw: () => director.yaw } );
		this.first = new FirstPersonController( { ...common, camera: this.firstCam, eyeHeight: 1.62 } );
		this.first.enabled = false;

		for ( const ctrl of [ this.third, this.first ] as CharacterController[] ) {

			ctrl.events.on( 'jump', () => {

				deps.audio.play( 'jump', { volume: 0.5, rateJitter: 0.08 } );
				this.animator.play( 'jump', { loop: false, fade: 0.1, timeScale: 1.4 } );

			} );
			ctrl.events.on( 'land', ( { fallSpeed } ) => {

				if ( fallSpeed < 4 ) return;
				deps.audio.play( 'land', { volume: Math.min( 1, fallSpeed / 12 ) } );
				deps.particles.burst( 'dust', this.body.position, 18 );
				if ( fallSpeed > 9 ) director.shake.add( Math.min( 0.6, fallSpeed / 25 ) );
				if ( fallSpeed > 16 ) this.health.damage( ( fallSpeed - 16 ) * 6, 'fall' );

			} );
			ctrl.events.on( 'footstep', ( { running } ) => deps.audio.play( 'footstep', { volume: running ? 0.35 : 0.22, rateJitter: 0.15, position: this.body.position } ) );

		}

		this.health.events.on( 'damaged', () => {

			director.shake.add( 0.35 );
			deps.audio.play( 'hit', { volume: 0.7 } );
			input.rumble( 180, 0.7, 0.5 );

		} );

	}

	get controller(): CharacterController {

		return this.view === 'third' ? this.third : this.first;

	}

	async init(): Promise<void> {

		await this.deps.game.addSystem( this.third );
		await this.deps.game.addSystem( this.first );
		// Start behind the player (camera on +Z looking -Z) instead of deriving the angles from
		// the renderer's default camera at the origin.
		this.model.rotation.y = Math.PI;
		this.third.facing = Math.PI;
		this.deps.director.setMode( 'thirdPerson', 0 );
		this.thirdCam.yaw = 0;
		this.thirdCam.pitch = 0.32;

	}

	setView( view: 'third' | 'first' ): void {

		if ( view === this.view ) return;
		this.view = view;
		this.third.enabled = view === 'third';
		this.first.enabled = view === 'first';
		// Hide the body in first person (avoids clipping into the camera).
		this.model.visible = view === 'third';
		if ( view === 'first' ) this.firstCam.yaw = this.thirdCam.yaw;
		else this.thirdCam.yaw = this.firstCam.yaw;
		this.deps.director.setMode( view === 'third' ? 'thirdPerson' : 'firstPerson', 0.45 );

	}

	/** Called once per frame by the game script. */
	update( dt: number ): void {

		const ctrl = this.controller;
		// First person: keep the hidden model in sync for shadows / multiplayer facing.
		if ( this.view === 'first' ) {

			this.model.position.copy( this.body.position );
			this.model.rotation.y = this.firstCam.yaw + Math.PI;

		}

		this.animator.setSpeed( this.body.grounded ? ctrl.speedRatio : 0 );
		this.attackCooldown -= dt;
		if ( this.deps.input.wasPressed( 'attack' ) && this.attackCooldown <= 0 && ! this.health.dead ) this.attack();
		this.health.update( dt );

	}

	/** Punch: animation + impulse on physics props in front of the player. */
	attack(): void {

		this.attackCooldown = 0.6;
		this.animator.play( 'punch', { loop: false, fade: 0.08, timeScale: 1.6 } );
		this.deps.audio.play( 'laser', { volume: 0.25, rate: 0.6 } );
		const facing = this.facingDirection;
		const origin = this.body.position.clone().setY( this.body.position.y + 1.0 );
		const hit = this.deps.physics.raycast( origin, facing, 1.8, { excludeBody: this.body.body } );
		if ( hit?.entry && hit.entry.body.isDynamic() ) {

			this.deps.physics.applyImpulse( hit.entry, facing.clone().multiplyScalar( 6 ).setY( 2.5 ) );
			this.deps.particles.burst( 'sparks', hit.point, 24 );
			this.deps.audio.play( 'hit', { volume: 0.5, position: hit.point } );

		}

	}

	get facingDirection(): Vector3 {

		const yaw = this.view === 'third' ? this.third.facing : this.firstCam.yaw + Math.PI;
		return new Vector3( Math.sin( yaw ), 0, Math.cos( yaw ) );

	}

	get position(): Vector3 {

		return this.body.position;

	}

	/** Network/animation state string. */
	get animState(): string {

		if ( this.health.dead ) return 'death';
		return this.controller.state;

	}

	respawn(): void {

		this.body.teleport( this.spawn.clone().add( new Vector3( 0, 0.2, 0 ) ) );
		this.health.revive( 1 );
		this.animator.stop();

	}

}

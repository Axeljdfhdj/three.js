import { PerspectiveCamera, Vector3, type Camera } from 'three';
import { gsap } from 'gsap';
import type { Game, System } from '../core/Game.ts';
import { CameraShake } from './CameraShake.ts';
import { FixedCamera } from './FixedCamera.ts';
import { createPose, type CameraMode, type CameraPose } from './types.ts';

export interface PathKeyframe {
	position: Vector3;
	lookAt: Vector3;
	/** Seconds to reach this keyframe from the previous one. */
	duration: number;
	fov?: number;
	ease?: string;
}

/**
 * Owns the active camera behaviour. Switch modes with smooth GSAP-eased blends, play
 * cinematic paths, add screen shake and FOV kicks. Runs in lateUpdate (priority 900),
 * after gameplay has moved the targets.
 */
export class CameraDirector implements System {

	readonly name = 'camera';
	priority = 900;
	readonly modes = new Map<string, CameraMode>();
	readonly shake = new CameraShake();
	active: CameraMode | null = null;
	/** Added to the mode's FOV (sprint / aim kicks). Tween it freely. */
	fovOffset = 0;
	camera!: Camera;

	private pose = createPose();
	private fromPose = createPose();
	private blend = { t: 1 };
	private blendTween?: gsap.core.Tween;
	private pathTimeline?: gsap.core.Timeline;
	private fovTween?: gsap.core.Tween;

	init( game: Game ): void {

		this.camera = game.camera;
		this.readCamera( this.pose );

	}

	add( mode: CameraMode ): this {

		this.modes.set( mode.name, mode );
		return this;

	}

	get<T extends CameraMode>( name: string ): T | undefined {

		return this.modes.get( name ) as T | undefined;

	}

	/** Activate a mode. `transition` > 0 blends from the current view over that many seconds. */
	setMode( name: string, transition = 0.6, ease = 'power2.inOut' ): CameraMode {

		const mode = this.modes.get( name );
		if ( ! mode ) throw new Error( `CameraDirector: unknown mode "${name}"` );
		if ( mode === this.active ) return mode;
		this.readCamera( this.fromPose );
		this.active?.exit?.();
		mode.enter?.( this.fromPose );
		this.active = mode;
		this.blendTween?.kill();
		if ( transition > 0 ) {

			this.blend.t = 0;
			this.blendTween = gsap.to( this.blend, { t: 1, duration: transition, ease } );

		} else this.blend.t = 1;

		return mode;

	}

	/** Yaw for camera-relative movement. */
	get yaw(): number {

		return this.active?.yaw ?? 0;

	}

	/** Temporarily change FOV (e.g. +8 while sprinting, -20 while aiming). */
	kickFov( offset: number, duration = 0.25 ): void {

		this.fovTween?.kill();
		this.fovTween = gsap.to( this, { fovOffset: offset, duration, ease: 'power2.out' } );

	}

	/**
	 * Fly the camera along keyframes (cutscene). Resolves when done and restores the previous mode.
	 */
	playPath( keyframes: PathKeyframe[], options: { returnTo?: string; returnTransition?: number } = {} ): Promise<void> {

		const previous = this.active?.name;
		let cine = this.get<FixedCamera>( '__cinematic' );
		if ( ! cine ) this.add( cine = new FixedCamera( '__cinematic' ) );
		this.readCamera( this.fromPose );
		cine.position.copy( this.fromPose.position );
		cine.lookAt.copy( this.fromPose.position ).add( new Vector3( 0, 0, - 1 ).applyQuaternion( this.fromPose.quaternion ) );
		cine.fov = this.fromPose.fov;
		this.setMode( '__cinematic', 0 );
		this.pathTimeline?.kill();

		return new Promise( ( resolve ) => {

			const tl = gsap.timeline( {
				onComplete: () => {

					const back = options.returnTo ?? previous;
					if ( back ) this.setMode( back, options.returnTransition ?? 0.8 );
					resolve();

				}
			} );
			for ( const k of keyframes ) {

				const ease = k.ease ?? 'sine.inOut';
				tl.addLabel( 'k' );
				tl.to( cine!.position, { x: k.position.x, y: k.position.y, z: k.position.z, duration: k.duration, ease }, 'k' );
				tl.to( cine!.lookAt, { x: k.lookAt.x, y: k.lookAt.y, z: k.lookAt.z, duration: k.duration, ease }, 'k' );
				if ( k.fov ) tl.to( cine!, { fov: k.fov, duration: k.duration, ease }, 'k' );

			}

			this.pathTimeline = tl;

		} );

	}

	get isPlayingPath(): boolean {

		return !! this.pathTimeline?.isActive();

	}

	lateUpdate( dt: number ): void {

		if ( ! this.active ) return;
		// Cameras keep moving while the game is paused only if dt > 0; use real time for blends via GSAP.
		this.active.update( dt, this.pose );

		if ( this.blend.t < 1 ) {

			this.pose.position.lerpVectors( this.fromPose.position, this.pose.position, this.blend.t );
			this.pose.quaternion.slerpQuaternions( this.fromPose.quaternion, this.pose.quaternion, this.blend.t );
			this.pose.fov = this.fromPose.fov + ( this.pose.fov - this.fromPose.fov ) * this.blend.t;

		}

		this.shake.apply( dt, this.pose );
		this.applyPose( this.pose );

	}

	private readCamera( out: CameraPose ): void {

		if ( ! this.camera ) return;
		out.position.copy( this.camera.position );
		out.quaternion.copy( this.camera.quaternion );
		out.fov = ( this.camera as PerspectiveCamera ).fov ?? 60;

	}

	private applyPose( pose: CameraPose ): void {

		this.camera.position.copy( pose.position );
		this.camera.quaternion.copy( pose.quaternion );
		const cam = this.camera as PerspectiveCamera;
		if ( cam.isPerspectiveCamera ) {

			const fov = pose.fov + this.fovOffset;
			if ( Math.abs( cam.fov - fov ) > 1e-3 ) {

				cam.fov = fov;
				cam.updateProjectionMatrix();

			}

		}

		this.camera.updateMatrixWorld();

	}

	dispose(): void {

		this.blendTween?.kill();
		this.pathTimeline?.kill();
		this.fovTween?.kill();

	}

}

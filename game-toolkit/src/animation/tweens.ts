import { gsap } from 'gsap';
import type { Material, Object3D, Color } from 'three';
import type { Game } from '../core/Game.ts';

export { gsap };

/** Gently bob an object up and down forever (pickups, floating platforms). Returns the tween. */
export function floatBob( object: Object3D, amplitude = 0.25, duration = 1.4 ): gsap.core.Tween {

	return gsap.to( object.position, { y: `+=${amplitude}`, duration, ease: 'sine.inOut', yoyo: true, repeat: - 1 } );

}

/** Continuous Y rotation in radians per second. */
export function spin( object: Object3D, speed = 1 ): gsap.core.Tween {

	return gsap.to( object.rotation, { y: `+=${Math.PI * 2}`, duration: ( Math.PI * 2 ) / speed, ease: 'none', repeat: - 1 } );

}

/** Scale in from zero with an overshoot. */
export function popIn( object: Object3D, duration = 0.45, scale = 1 ): Promise<void> {

	object.scale.setScalar( 0.001 );
	return new Promise( ( resolve ) => {

		gsap.to( object.scale, { x: scale, y: scale, z: scale, duration, ease: 'back.out(2)', onComplete: resolve } );

	} );

}

/** Scale out to zero, optionally removing the object afterwards. */
export function popOut( object: Object3D, duration = 0.3, remove = true ): Promise<void> {

	return new Promise( ( resolve ) => {

		gsap.to( object.scale, {
			x: 0.001, y: 0.001, z: 0.001, duration, ease: 'back.in(2)', onComplete: () => {

				if ( remove ) object.removeFromParent();
				resolve();

			}
		} );

	} );

}

/** Flash an emissive color (hit feedback). */
export function flashEmissive( material: Material & { emissive?: Color; emissiveIntensity?: number }, color = 0xffffff, duration = 0.25 ): void {

	if ( ! material.emissive ) return;
	const original = material.emissive.getHex();
	const originalIntensity = material.emissiveIntensity ?? 1;
	material.emissive.setHex( color );
	material.emissiveIntensity = 2;
	gsap.to( material, {
		emissiveIntensity: originalIntensity, duration, ease: 'power2.out', onComplete: () => {

			material.emissive!.setHex( original );

		}
	} );

}

/** Fade all materials of an object to an opacity. */
export function fadeObject( object: Object3D, opacity: number, duration = 0.5 ): Promise<void> {

	const mats: Material[] = [];
	object.traverse( ( o ) => {

		const m = ( o as { material?: Material | Material[] } ).material;
		if ( m ) mats.push( ...( Array.isArray( m ) ? m : [ m ] ) );

	} );
	mats.forEach( ( m ) => ( m.transparent = true ) );
	return new Promise( ( resolve ) => {

		gsap.to( mats, { opacity, duration, ease: 'power1.inOut', onComplete: resolve } );

	} );

}

/** Pause / resume every GSAP animation when the game pauses (menus, tab hidden). */
export function syncGsapWithGame( game: Game ): () => void {

	const offPause = game.events.on( 'pause', () => gsap.globalTimeline.pause() );
	const offResume = game.events.on( 'resume', () => gsap.globalTimeline.resume() );
	return () => {

		offPause();
		offResume();

	};

}

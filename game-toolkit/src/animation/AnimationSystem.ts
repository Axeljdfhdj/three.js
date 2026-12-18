import type { System } from '../core/Game.ts';
import type { CharacterAnimator } from './CharacterAnimator.ts';

/** Updates every registered CharacterAnimator (and plain mixers) once per frame. */
export class AnimationSystem implements System {

	readonly name = 'animation';
	priority = 800;
	readonly animators = new Set<{ update( dt: number ): void }>();

	add<T extends { update( dt: number ): void }>( animator: T ): T {

		this.animators.add( animator );
		return animator;

	}

	remove( animator: CharacterAnimator | { update( dt: number ): void } ): void {

		this.animators.delete( animator );

	}

	update( dt: number ): void {

		for ( const a of this.animators ) a.update( dt );

	}

}

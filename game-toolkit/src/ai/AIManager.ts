import { EntityManager, type GameEntity } from 'yuka';
import type { System } from '../core/Game.ts';

/**
 * Updates all Yuka entities (NPCs, triggers, custom GameEntities) on the game loop.
 * Runs in `fixedUpdate` so AI is deterministic and independent of frame rate.
 */
export class AIManager implements System {

	readonly name = 'ai';
	priority = 20;
	readonly entityManager = new EntityManager();

	add<T extends GameEntity>( entity: T ): T {

		this.entityManager.add( entity );
		return entity;

	}

	remove( entity: GameEntity ): void {

		this.entityManager.remove( entity );

	}

	get entities(): readonly GameEntity[] {

		return this.entityManager.entities;

	}

	fixedUpdate( dt: number ): void {

		this.entityManager.update( dt );

	}

	dispose(): void {

		this.entityManager.clear();

	}

}

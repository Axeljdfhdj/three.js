import type { Vector3 } from 'three';
import type { Game, System } from '../core/Game.ts';
import { ParticleEmitter, type EmitterConfig } from './ParticleEmitter.ts';
import { ParticlePresets, type ParticlePresetName } from './presets.ts';

/** Updates all emitters each frame and provides fire-and-forget one-shot effects. */
export class ParticleSystem implements System {

	readonly name = 'particles';
	priority = 500;
	readonly emitters = new Set<ParticleEmitter>();
	/** Global multiplier on emitter rates, set by quality settings (0.25 .. 1). */
	density = 1;
	private game!: Game;
	private time = 0;
	private oneShots = new Map<string, ParticleEmitter>();

	init( game: Game ): void {

		this.game = game;
		game.events.on( 'resize', () => this.updateScale() );

	}

	/** Create and add a looping emitter. */
	create( config: EmitterConfig | ParticlePresetName, overrides: EmitterConfig = {} ): ParticleEmitter {

		const base = typeof config === 'string' ? ParticlePresets[ config ] as EmitterConfig : config;
		const merged = { ...base, ...overrides };
		const e = new ParticleEmitter( { ...merged, rate: ( merged.rate ?? 20 ) * this.density } );
		this.add( e );
		return e;

	}

	add( emitter: ParticleEmitter ): ParticleEmitter {

		this.emitters.add( emitter );
		this.game.scene.add( emitter );
		emitter.setScale( this.game.renderer.domElement.height / 2 );
		return emitter;

	}

	remove( emitter: ParticleEmitter ): void {

		this.emitters.delete( emitter );
		emitter.removeFromParent();
		emitter.dispose();

	}

	/** One-shot burst at a position using a shared pooled emitter per preset. */
	burst( preset: ParticlePresetName, at: Vector3, count = 40, overrides: EmitterConfig = {} ): void {

		const key = preset + JSON.stringify( overrides );
		let e = this.oneShots.get( key );
		if ( ! e ) {

			e = this.create( preset, { ...overrides, rate: 0 } );
			e.emitting = false;
			this.oneShots.set( key, e );

		}

		e.burst( Math.max( 1, Math.round( count * this.density ) ), at );

	}

	private updateScale(): void {

		const s = this.game.renderer.domElement.height / 2;
		for ( const e of this.emitters ) e.setScale( s );

	}

	update( dt: number ): void {

		this.time += dt;
		for ( const e of this.emitters ) {

			e.update( dt, this.time );
			if ( e.autoRemove && ! e.emitting && e.aliveCount === 0 ) this.remove( e );

		}

	}

	get particleCount(): number {

		let n = 0;
		for ( const e of this.emitters ) n += e.aliveCount;
		return n;

	}

	dispose(): void {

		for ( const e of [ ...this.emitters ] ) this.remove( e );

	}

}

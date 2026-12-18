import { Raycaster, Vector3, Vector2, type Camera, type Object3D } from 'three';
import { EventBus } from '../core/EventBus.ts';
import type { Game, System } from '../core/Game.ts';

export interface Interactable {
	object: Object3D;
	/** Text shown in the prompt, e.g. "Open chest". */
	prompt: string | ( () => string );
	/** Max distance from the interactor. Default 2.5. */
	range?: number;
	enabled?: boolean;
	onInteract: ( interactor: unknown ) => void;
	/** Called when the item gains / loses focus (highlight). */
	onFocus?: ( focused: boolean ) => void;
}

export interface InteractionEvents {
	focus: Interactable | null;
	interact: Interactable;
}

export interface InteractionOptions {
	/** Returns the interactor's position (player feet or eyes). */
	origin: () => Vector3;
	/** 'look': aim with the camera center (first-person). 'nearest': closest in front of the player (third-person). */
	mode?: 'look' | 'nearest';
	/** For 'nearest': returns the player's facing direction (XZ). */
	facing?: () => Vector3;
	/** Input check, e.g. `() => input.wasPressed( 'interact' )`. */
	pressed: () => boolean;
	interactor?: unknown;
}

const _ray = new Raycaster();
const _center = new Vector2( 0, 0 );
const _p = new Vector3();
const _to = new Vector3();

/**
 * Focus + activate world objects. Exactly one interactable is focused at a time; UI shows
 * `prompt` for it and the interact action triggers `onInteract`.
 */
export class InteractionSystem implements System {

	readonly name = 'interaction';
	priority = 30;
	readonly events = new EventBus<InteractionEvents>();
	readonly items = new Set<Interactable>();
	focused: Interactable | null = null;
	/** Switch at runtime, e.g. 'look' in first person and 'nearest' in third person. */
	mode: 'look' | 'nearest';
	private camera!: Camera;
	private options: InteractionOptions;

	constructor( options: InteractionOptions ) {

		this.options = options;
		this.mode = options.mode ?? 'nearest';

	}

	init( game: Game ): void {

		this.camera = game.camera;

	}

	add( item: Interactable ): Interactable {

		this.items.add( item );
		return item;

	}

	remove( item: Interactable ): void {

		this.items.delete( item );
		if ( this.focused === item ) this.setFocus( null );

	}

	promptText( item = this.focused ): string {

		if ( ! item ) return '';
		return typeof item.prompt === 'function' ? item.prompt() : item.prompt;

	}

	private setFocus( item: Interactable | null ): void {

		if ( item === this.focused ) return;
		this.focused?.onFocus?.( false );
		this.focused = item;
		item?.onFocus?.( true );
		this.events.emit( 'focus', item );

	}

	update(): void {

		const origin = this.options.origin();
		let best: Interactable | null = null;

		if ( this.mode === 'look' ) {

			_ray.setFromCamera( _center, this.camera );
			const objects = [ ...this.items ].filter( ( i ) => i.enabled !== false ).map( ( i ) => i.object );
			const hit = _ray.intersectObjects( objects, true )[ 0 ];
			if ( hit ) {

				for ( const i of this.items ) {

					let o: Object3D | null = hit.object;
					while ( o && o !== i.object ) o = o.parent;
					if ( o && i.enabled !== false && i.object.getWorldPosition( _p ).distanceTo( origin ) <= ( i.range ?? 2.5 ) ) best = i;

				}

			}

		} else {

			const facing = this.options.facing?.();
			let bestScore = Infinity;
			for ( const i of this.items ) {

				if ( i.enabled === false ) continue;
				i.object.getWorldPosition( _p );
				const d = _p.distanceTo( origin );
				if ( d > ( i.range ?? 2.5 ) ) continue;
				let score = d;
				if ( facing ) {

					_to.subVectors( _p, origin ).setY( 0 ).normalize();
					const dot = _to.dot( facing );
					if ( dot < - 0.2 && d > 1 ) continue; // behind the player
					score -= dot * 0.8;

				}

				if ( score < bestScore ) {

					bestScore = score;
					best = i;

				}

			}

		}

		this.setFocus( best );
		if ( this.focused && this.options.pressed() ) {

			const item = this.focused;
			item.onInteract( this.options.interactor );
			this.events.emit( 'interact', item );

		}

	}

}

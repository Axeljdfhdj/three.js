import type { Game, System } from '../core/Game.ts';
import { InputManager, type InputManagerOptions } from './InputManager.ts';
import { TouchControls, type TouchControlsOptions } from './TouchControls.ts';

/**
 * Plugs an {@link InputManager} into the game loop: polls at the start of every frame
 * (priority -1000) and clears per-frame deltas at the end.
 */
export class InputSystem implements System {

	readonly name = 'input';
	priority = - 1000;
	readonly input: InputManager;
	touch?: TouchControls;
	private touchOptions?: TouchControlsOptions | false;

	constructor( options: InputManagerOptions & { touch?: TouchControlsOptions | false } = {} ) {

		this.input = new InputManager( options );
		this.touchOptions = options.touch;

	}

	init( game: Game ): void {

		this.input.attach();
		if ( this.touchOptions !== false ) this.touch = new TouchControls( this.input, this.touchOptions ?? {} );
		game.canvas.addEventListener( 'click', () => {

			if ( this.input.enabled ) this.input.requestPointerLock();

		} );

	}

	update( dt: number ): void {

		this.input.update( dt );

	}

	lateUpdate(): void {

		this.input.endFrame();

	}

	dispose(): void {

		this.input.dispose();
		this.touch?.dispose();

	}

}

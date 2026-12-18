import type { UIManager } from './UIManager.ts';

/**
 * A full-screen UI layer (menu, dialog, inventory...). Subclass and implement `build()`.
 * Screens are pushed onto {@link UIManager}'s stack; the top one receives navigation input.
 */
export abstract class Screen {

	ui!: UIManager;
	el!: HTMLElement;
	/** Darken + blur the game behind. */
	dim = true;
	/** Pause the game loop while visible. */
	pauseGame = true;
	/** Disable gameplay input while visible. */
	captureInput = true;
	/** For grid layouts: up/down move by this many items, left/right by one. 0 = vertical list. */
	navColumns = 0;

	abstract build(): HTMLElement;

	onShow?(): void;
	onHide?(): void;
	update?( dt: number ): void;

	/** Back / Escape / B button. Default: close this screen. */
	onBack(): void {

		this.ui.pop();

	}

	/** Elements reachable by keyboard / gamepad navigation, in order. */
	focusables(): HTMLElement[] {

		return [ ...this.el.querySelectorAll<HTMLElement>( '[data-nav]' ) ].filter( ( e ) => ! ( e as HTMLButtonElement ).disabled && e.offsetParent !== null );

	}

}

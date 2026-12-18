import { gsap } from 'gsap';
import type { Game, System } from '../core/Game.ts';
import { h } from './dom.ts';
import { HUD } from './HUD.ts';
import type { Screen } from './Screen.ts';
import { DEFAULT_THEME, injectStyles, type UITheme } from './theme.ts';

/** Minimal input surface used for menu navigation (InputManager satisfies it). */
export interface UIInput {
	wasPressed( action: string ): boolean;
	enabled: boolean;
	exitPointerLock?(): void;
	lastDevice?: string;
}

export interface UIManagerOptions {
	input?: UIInput;
	theme?: Partial<UITheme>;
	container?: HTMLElement;
	/** Seconds for screen transitions. Default 0.25. */
	transition?: number;
}

/**
 * Screen stack + HUD. Handles transitions (GSAP), game pause, gameplay-input capture and
 * keyboard / gamepad navigation of menus (uiUp / uiDown / uiLeft / uiRight / uiConfirm / uiBack).
 */
export class UIManager implements System {

	readonly name = 'ui';
	priority = 1000;
	readonly root: HTMLDivElement;
	readonly hud = new HUD();
	readonly stack: Screen[] = [];
	input?: UIInput;
	transition: number;
	private screensLayer: HTMLDivElement;
	private focusIndex = 0;
	private game?: Game;
	private lastTime = 0;
	private savedFocus = new WeakMap<Screen, number>();
	private navCooldown = 0;
	/** Ignore navigation on the frame a screen opens (the key that opened it is still "pressed"). */
	private skipInput = false;

	constructor( options: UIManagerOptions = {} ) {

		injectStyles( { ...DEFAULT_THEME, ...options.theme } );
		this.input = options.input;
		this.transition = options.transition ?? 0.25;
		this.screensLayer = h( 'div', { class: 'gtk-layer' } );
		this.root = h( 'div', { class: 'gtk-ui' }, this.hud.root, this.screensLayer );
		( options.container ?? document.body ).appendChild( this.root );

	}

	init( game: Game ): void {

		this.game = game;

	}

	get top(): Screen | undefined {

		return this.stack[ this.stack.length - 1 ];

	}

	has( screen: Screen ): boolean {

		return this.stack.includes( screen );

	}

	/** Show a screen above the current one. */
	push( screen: Screen ): Screen {

		screen.ui = this;
		screen.el = screen.build();
		screen.el.classList.add( 'gtk-screen' );
		if ( screen.dim ) screen.el.classList.add( 'gtk-dim' );
		// Prevent buttons from taking native focus (Enter would click twice).
		screen.el.addEventListener( 'mousedown', ( e ) => {

			if ( ( e.target as HTMLElement ).closest( 'button' ) ) e.preventDefault();

		} );
		screen.el.addEventListener( 'mouseover', ( e ) => {

			const nav = ( e.target as HTMLElement ).closest<HTMLElement>( '[data-nav]' );
			if ( nav ) this.setFocus( screen.focusables().indexOf( nav ) );

		} );
		if ( this.top ) this.savedFocus.set( this.top, this.focusIndex );
		this.top?.el.style.setProperty( 'pointer-events', 'none' );
		this.stack.push( screen );
		this.screensLayer.append( screen.el );
		gsap.fromTo( screen.el, { opacity: 0 }, { opacity: 1, duration: this.transition, ease: 'power2.out' } );
		const panel = screen.el.querySelector( '.gtk-panel' );
		if ( panel ) gsap.fromTo( panel, { y: 24, scale: 0.97 }, { y: 0, scale: 1, duration: this.transition + 0.1, ease: 'back.out(1.6)' } );
		this.focusIndex = 0;
		this.setFocus( 0 );
		this.skipInput = true;
		screen.onShow?.();
		this.syncState();
		return screen;

	}

	/** Close the top screen (or a specific one). */
	pop( screen = this.top ): void {

		if ( ! screen ) return;
		const i = this.stack.indexOf( screen );
		if ( i < 0 ) return;
		this.stack.splice( i, 1 );
		screen.onHide?.();
		const el = screen.el;
		gsap.to( el, { opacity: 0, duration: this.transition * 0.8, ease: 'power1.in', onComplete: () => el.remove() } );
		el.style.pointerEvents = 'none';
		this.top?.el.style.removeProperty( 'pointer-events' );
		// Return focus to the item that opened the closed screen (e.g. "Settings").
		const restore = this.top ? this.savedFocus.get( this.top ) ?? 0 : 0;
		this.focusIndex = restore;
		if ( this.top ) this.setFocus( restore );
		this.skipInput = true;
		this.syncState();

	}

	/** Replace the whole stack with one screen. */
	replace( screen: Screen ): Screen {

		while ( this.stack.length ) this.pop();
		return this.push( screen );

	}

	clear(): void {

		while ( this.stack.length ) this.pop();

	}

	/** Shortcut for `hud.toast`. */
	toast( text: string, type: 'info' | 'success' | 'danger' = 'info', duration?: number ): void {

		this.hud.toast( text, type, duration );

	}

	private syncState(): void {

		const pause = this.stack.some( ( s ) => s.pauseGame );
		const capture = this.stack.some( ( s ) => s.captureInput );
		if ( this.game ) {

			if ( pause ) this.game.pause(); else this.game.resume();

		}

		if ( this.input ) {

			this.input.enabled = ! capture;
			if ( capture ) this.input.exitPointerLock?.();

		}

	}

	private setFocus( index: number ): void {

		const items = this.top?.focusables() ?? [];
		items.forEach( ( e ) => e.classList.remove( 'gtk-focus' ) );
		if ( ! items.length ) return;
		this.focusIndex = ( index + items.length ) % items.length;
		const el = items[ this.focusIndex ];
		el.classList.add( 'gtk-focus' );
		el.scrollIntoView?.( { block: 'nearest' } );

	}

	/** Currently highlighted navigable element. */
	get focusedElement(): HTMLElement | undefined {

		return this.top?.focusables()[ this.focusIndex ];

	}

	update( dt: number ): void {

		const top = this.top;
		// Menus run while the game is paused (dt = 0) and at any frame rate: use wall-clock time.
		void dt;
		const now = performance.now();
		const realDt = this.lastTime ? Math.min( 0.1, ( now - this.lastTime ) / 1000 ) : 1 / 60;
		this.lastTime = now;
		top?.update?.( realDt );
		if ( this.skipInput ) {

			this.skipInput = false;
			return;

		}

		if ( ! top || ! this.input ) return;
		const inp = this.input;
		this.navCooldown -= realDt;
		const items = top.focusables();
		const cols = top.navColumns;
		const left = inp.wasPressed( 'uiLeft' ), right = inp.wasPressed( 'uiRight' );
		if ( inp.wasPressed( 'uiDown' ) ) this.setFocus( this.focusIndex + ( cols || 1 ) );
		if ( inp.wasPressed( 'uiUp' ) ) this.setFocus( this.focusIndex - ( cols || 1 ) );
		if ( cols && ( left || right ) ) this.setFocus( this.focusIndex + ( right ? 1 : - 1 ) );
		const el = items[ this.focusIndex ];
		if ( ! cols && el && ( left || right ) ) adjust( el, right ? 1 : - 1 );
		if ( el && inp.wasPressed( 'uiConfirm' ) && this.navCooldown <= 0 ) {

			this.navCooldown = 0.15;
			if ( el instanceof HTMLInputElement && el.type === 'range' ) return;
			el.click();

		} else if ( inp.wasPressed( 'uiBack' ) && this.navCooldown <= 0 ) {

			this.navCooldown = 0.15;
			top.onBack();

		}

	}

	dispose(): void {

		this.root.remove();

	}

}

/** Left / right on a focused control: sliders step, selects cycle, toggles flip. */
function adjust( el: HTMLElement, dir: number ): void {

	const control = el.matches( 'input,select,button.gtk-toggle' ) ? el : el.querySelector<HTMLElement>( 'input,select,button.gtk-toggle' );
	if ( ! control ) return;
	if ( control instanceof HTMLInputElement && control.type === 'range' ) {

		const step = Number( control.step ) || 1;
		control.value = String( Math.min( Number( control.max ), Math.max( Number( control.min ), Number( control.value ) + dir * step ) ) );
		control.dispatchEvent( new Event( 'input', { bubbles: true } ) );

	} else if ( control instanceof HTMLSelectElement ) {

		control.selectedIndex = ( control.selectedIndex + dir + control.options.length ) % control.options.length;
		control.dispatchEvent( new Event( 'change', { bubbles: true } ) );

	} else control.click();

}

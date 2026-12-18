import type { InputManager } from './InputManager.ts';

export interface TouchButtonDef {
	/** Virtual button id, bound as `Touch:<id>`. */
	id: string;
	label: string;
	/** Position from bottom-right in px. */
	right: number;
	bottom: number;
	size?: number;
}

export interface TouchControlsOptions {
	container?: HTMLElement;
	buttons?: TouchButtonDef[];
	/** Joystick radius in px. Default 60. */
	joystickRadius?: number;
	/** Show even on non-touch devices (for testing). Default false. */
	force?: boolean;
}

export const DEFAULT_TOUCH_BUTTONS: TouchButtonDef[] = [
	{ id: 'jump', label: '⤒', right: 24, bottom: 24, size: 76 },
	{ id: 'interact', label: 'E', right: 112, bottom: 36 },
	{ id: 'attack', label: '✦', right: 36, bottom: 112 },
	{ id: 'sprint', label: '»', right: 124, bottom: 120 },
	{ id: 'camera', label: '◎', right: 24, bottom: 200, size: 44 },
	{ id: 'inventory', label: '▤', right: 80, bottom: 200, size: 44 }
];

export function isTouchDevice(): boolean {

	return typeof window !== 'undefined' && ( 'ontouchstart' in window || navigator.maxTouchPoints > 0 || matchMedia( '(pointer: coarse)' ).matches );

}

/**
 * On-screen mobile controls: a floating virtual joystick on the left half of the screen,
 * drag-to-look on the right half, and configurable action buttons. Writes into an
 * {@link InputManager} as `TouchAxis:moveX|moveY`, `Touch:<id>` and touch look deltas.
 */
export class TouchControls {

	readonly root: HTMLDivElement;
	private input: InputManager;
	private radius: number;
	private stickPointer = - 1;
	private lookPointer = - 1;
	private origin = { x: 0, y: 0 };
	private lastLook = { x: 0, y: 0 };
	private base: HTMLDivElement;
	private knob: HTMLDivElement;
	private visible = false;

	constructor( input: InputManager, options: TouchControlsOptions = {} ) {

		this.input = input;
		this.radius = options.joystickRadius ?? 60;
		const container = options.container ?? document.body;

		this.root = el( 'div', 'gtk-touch' );
		Object.assign( this.root.style, { position: 'fixed', inset: '0', zIndex: '20', touchAction: 'none', userSelect: 'none', webkitUserSelect: 'none', display: 'none' } );

		this.base = el( 'div' );
		Object.assign( this.base.style, {
			position: 'absolute', width: `${this.radius * 2}px`, height: `${this.radius * 2}px`, borderRadius: '50%',
			border: '2px solid rgba(255,255,255,.35)', background: 'rgba(0,0,0,.15)', display: 'none', pointerEvents: 'none'
		} );
		this.knob = el( 'div' );
		Object.assign( this.knob.style, {
			position: 'absolute', width: '48px', height: '48px', borderRadius: '50%', background: 'rgba(255,255,255,.55)',
			left: `${this.radius - 24}px`, top: `${this.radius - 24}px`
		} );
		this.base.appendChild( this.knob );
		this.root.appendChild( this.base );

		for ( const def of options.buttons ?? DEFAULT_TOUCH_BUTTONS ) this.addButton( def );

		this.root.addEventListener( 'pointerdown', this.onDown );
		this.root.addEventListener( 'pointermove', this.onMove );
		this.root.addEventListener( 'pointerup', this.onUp );
		this.root.addEventListener( 'pointercancel', this.onUp );
		container.appendChild( this.root );

		if ( options.force || isTouchDevice() ) this.show();

	}

	addButton( def: TouchButtonDef ): HTMLButtonElement {

		const size = def.size ?? 60;
		const b = document.createElement( 'button' );
		b.className = 'gtk-touch-btn';
		b.textContent = def.label;
		b.dataset.touchId = def.id;
		Object.assign( b.style, {
			position: 'absolute', right: `${def.right}px`, bottom: `${def.bottom}px`, width: `${size}px`, height: `${size}px`,
			borderRadius: '50%', border: '2px solid rgba(255,255,255,.5)', background: 'rgba(20,20,30,.45)', color: '#fff',
			font: `600 ${Math.round( size * 0.38 )}px system-ui, sans-serif`, touchAction: 'none'
		} );
		const release = ( e: PointerEvent ) => {

			e.stopPropagation();
			this.input.setVirtualButton( def.id, false );
			b.style.background = 'rgba(20,20,30,.45)';

		};

		b.addEventListener( 'pointerdown', ( e ) => {

			e.stopPropagation();
			capture( b, e.pointerId );
			this.input.setVirtualButton( def.id, true );
			b.style.background = 'rgba(120,160,255,.6)';

		} );
		b.addEventListener( 'pointerup', release );
		b.addEventListener( 'pointercancel', release );
		this.root.appendChild( b );
		return b;

	}

	show(): void {

		this.visible = true;
		this.root.style.display = 'block';

	}

	hide(): void {

		this.visible = false;
		this.root.style.display = 'none';
		this.input.setVirtualAxis( 'moveX', 0 );
		this.input.setVirtualAxis( 'moveY', 0 );

	}

	get isVisible(): boolean {

		return this.visible;

	}

	private onDown = ( e: PointerEvent ) => {

		capture( this.root, e.pointerId );
		if ( e.clientX < window.innerWidth * 0.45 && this.stickPointer < 0 ) {

			this.stickPointer = e.pointerId;
			this.origin = { x: e.clientX, y: e.clientY };
			Object.assign( this.base.style, { display: 'block', left: `${e.clientX - this.radius}px`, top: `${e.clientY - this.radius}px` } );
			this.updateStick( e.clientX, e.clientY );

		} else if ( this.lookPointer < 0 ) {

			this.lookPointer = e.pointerId;
			this.lastLook = { x: e.clientX, y: e.clientY };

		}

	};

	private onMove = ( e: PointerEvent ) => {

		if ( e.pointerId === this.stickPointer ) this.updateStick( e.clientX, e.clientY );
		else if ( e.pointerId === this.lookPointer ) {

			this.input.addTouchLook( e.clientX - this.lastLook.x, e.clientY - this.lastLook.y );
			this.lastLook = { x: e.clientX, y: e.clientY };

		}

	};

	private onUp = ( e: PointerEvent ) => {

		if ( e.pointerId === this.stickPointer ) {

			this.stickPointer = - 1;
			this.base.style.display = 'none';
			this.input.setVirtualAxis( 'moveX', 0 );
			this.input.setVirtualAxis( 'moveY', 0 );

		} else if ( e.pointerId === this.lookPointer ) this.lookPointer = - 1;

	};

	private updateStick( x: number, y: number ): void {

		let dx = x - this.origin.x;
		let dy = y - this.origin.y;
		const len = Math.hypot( dx, dy );
		if ( len > this.radius ) {

			dx = ( dx / len ) * this.radius;
			dy = ( dy / len ) * this.radius;

		}

		this.knob.style.left = `${this.radius - 24 + dx}px`;
		this.knob.style.top = `${this.radius - 24 + dy}px`;
		this.input.setVirtualAxis( 'moveX', dx / this.radius );
		this.input.setVirtualAxis( 'moveY', - dy / this.radius );

	}

	dispose(): void {

		this.root.remove();

	}

}

function el( tag: string, className?: string ): HTMLDivElement {

	const e = document.createElement( tag ) as HTMLDivElement;
	if ( className ) e.className = className;
	return e;

}

/** Pointer capture is best-effort: it throws for pointers the browser no longer tracks. */
function capture( element: Element, pointerId: number ): void {

	try {

		element.setPointerCapture( pointerId );

	} catch { /* ignore */ }

}

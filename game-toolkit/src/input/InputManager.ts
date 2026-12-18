import { EventBus } from '../core/EventBus.ts';
import { DEFAULT_BINDINGS, applyRadialDeadzone, bindingLabel, type InputBindings, type Binding } from './bindings.ts';

export type InputDevice = 'keyboard' | 'gamepad' | 'touch';

export interface InputManagerOptions {
	bindings?: InputBindings;
	/** Element that receives mouse events and pointer lock. Default: document.body. */
	element?: HTMLElement;
	/** Radians per pixel of mouse movement. Default 0.0022. */
	mouseSensitivity?: number;
	/** Radians per second at full right-stick deflection. Default 3. */
	stickSensitivity?: number;
	/** Radians per pixel of touch drag. Default 0.005. */
	touchSensitivity?: number;
	invertY?: boolean;
	deadzone?: number;
	/** Prevent default browser behaviour for bound keys (scrolling on Space/arrows, Tab focus). Default true. */
	preventDefault?: boolean;
}

interface InputEvents {
	deviceChanged: InputDevice;
	action: { action: string; pressed: boolean };
}

/**
 * Unified keyboard / mouse / gamepad / touch input with action mapping.
 *
 * Call `update()` once per frame **before** gameplay systems (the {@link InputSystem} does this
 * at priority -1000). Read `isDown` / `wasPressed` / `getAxis` / `consumeLook` afterwards.
 *
 * `wasPressed` is true for exactly one frame. When gameplay runs in `fixedUpdate`, latch the
 * edge in `update` (see the movement controllers) so a press is never lost on frames
 * without a fixed step.
 */
export class InputManager {

	readonly events = new EventBus<InputEvents>();
	bindings: InputBindings;
	mouseSensitivity: number;
	stickSensitivity: number;
	touchSensitivity: number;
	invertY: boolean;
	deadzone: number;
	lastDevice: InputDevice = 'keyboard';
	/** Disable to ignore all gameplay input (e.g. while a menu is open). UI actions still update. */
	enabled = true;

	private element: HTMLElement;
	private preventDefault: boolean;
	private keys = new Set<string>();
	private mouseButtons = new Set<number>();
	private virtualButtons = new Set<string>();
	/** Bindings pressed since the last update(): a tap shorter than one frame still registers. */
	private tapped = new Set<string>();
	private virtualAxes = new Map<string, number>();
	private padButtons: number[] = [];
	private padAxes: number[] = [];
	private current = new Map<string, boolean>();
	private previous = new Map<string, boolean>();
	private mouseDX = 0;
	private mouseDY = 0;
	private touchDX = 0;
	private touchDY = 0;
	private wheel = 0;
	private boundCodes = new Set<string>();
	private attached = false;
	private frameDelta = 1 / 60;

	constructor( options: InputManagerOptions = {} ) {

		this.bindings = structuredClone( options.bindings ?? DEFAULT_BINDINGS );
		this.element = options.element ?? ( typeof document !== 'undefined' ? document.body : ( undefined as unknown as HTMLElement ) );
		this.mouseSensitivity = options.mouseSensitivity ?? 0.0022;
		this.stickSensitivity = options.stickSensitivity ?? 3;
		this.touchSensitivity = options.touchSensitivity ?? 0.005;
		this.invertY = options.invertY ?? false;
		this.deadzone = options.deadzone ?? 0.15;
		this.preventDefault = options.preventDefault ?? true;
		this.rebuildBoundCodes();

	}

	// ---------------------------------------------------------------- DOM wiring

	attach(): this {

		if ( this.attached ) return this;
		this.attached = true;
		window.addEventListener( 'keydown', this.onKeyDown );
		window.addEventListener( 'keyup', this.onKeyUp );
		window.addEventListener( 'blur', this.onBlur );
		this.element.addEventListener( 'mousedown', this.onMouseDown );
		window.addEventListener( 'mouseup', this.onMouseUp );
		window.addEventListener( 'mousemove', this.onMouseMove );
		this.element.addEventListener( 'wheel', this.onWheel, { passive: true } );
		this.element.addEventListener( 'contextmenu', this.onContextMenu );
		return this;

	}

	detach(): void {

		if ( ! this.attached ) return;
		this.attached = false;
		window.removeEventListener( 'keydown', this.onKeyDown );
		window.removeEventListener( 'keyup', this.onKeyUp );
		window.removeEventListener( 'blur', this.onBlur );
		this.element.removeEventListener( 'mousedown', this.onMouseDown );
		window.removeEventListener( 'mouseup', this.onMouseUp );
		window.removeEventListener( 'mousemove', this.onMouseMove );
		this.element.removeEventListener( 'wheel', this.onWheel );
		this.element.removeEventListener( 'contextmenu', this.onContextMenu );

	}

	private onKeyDown = ( e: KeyboardEvent ) => {

		if ( isTypingTarget( e.target ) ) return;
		if ( this.preventDefault && this.boundCodes.has( e.code ) ) e.preventDefault();
		this.setKey( e.code, true );

	};

	private onKeyUp = ( e: KeyboardEvent ) => this.setKey( e.code, false );

	private onBlur = () => {

		this.keys.clear();
		this.mouseButtons.clear();
		this.tapped.clear();

	};

	private onMouseDown = ( e: MouseEvent ) => this.setMouseButton( e.button, true );
	private onMouseUp = ( e: MouseEvent ) => this.setMouseButton( e.button, false );
	private onContextMenu = ( e: Event ) => e.preventDefault();
	private onWheel = ( e: WheelEvent ) => {

		this.wheel += Math.sign( e.deltaY );

	};

	private onMouseMove = ( e: MouseEvent ) => {

		if ( ! this.isPointerLocked ) return;
		this.addMouseDelta( e.movementX, e.movementY );

	};

	get isPointerLocked(): boolean {

		return typeof document !== 'undefined' && document.pointerLockElement === this.element;

	}

	/** Must be called from a user gesture (click / key press). */
	requestPointerLock(): void {

		if ( this.lastDevice === 'touch' || this.isPointerLocked ) return;
		const p = this.element.requestPointerLock?.() as unknown as Promise<void> | undefined;
		p?.catch?.( () => { /* user gesture missing or denied: ignore */ } );

	}

	exitPointerLock(): void {

		if ( this.isPointerLocked ) document.exitPointerLock();

	}

	// ---------------------------------------------------------------- raw input (also used by tests & TouchControls)

	setKey( code: string, down: boolean ): void {

		if ( down ) this.keys.add( code ); else this.keys.delete( code );
		if ( down ) {

			this.tapped.add( `Key:${code}` );
			this.setDevice( 'keyboard' );

		}

	}

	setMouseButton( button: number, down: boolean ): void {

		if ( down ) this.mouseButtons.add( button ); else this.mouseButtons.delete( button );
		if ( down ) {

			this.tapped.add( `Mouse:${button}` );
			this.setDevice( 'keyboard' );

		}

	}

	addMouseDelta( dx: number, dy: number ): void {

		this.mouseDX += dx;
		this.mouseDY += dy;

	}

	setVirtualButton( id: string, down: boolean ): void {

		if ( down ) this.virtualButtons.add( id ); else this.virtualButtons.delete( id );
		if ( down ) {

			this.tapped.add( `Touch:${id}` );
			this.setDevice( 'touch' );

		}

	}

	setVirtualAxis( id: string, value: number ): void {

		this.virtualAxes.set( id, value );
		if ( value !== 0 ) this.setDevice( 'touch' );

	}

	addTouchLook( dx: number, dy: number ): void {

		this.touchDX += dx;
		this.touchDY += dy;
		this.setDevice( 'touch' );

	}

	private setDevice( device: InputDevice ): void {

		if ( this.lastDevice === device ) return;
		this.lastDevice = device;
		this.events.emit( 'deviceChanged', device );

	}

	// ---------------------------------------------------------------- per-frame update

	/** Poll gamepads and compute action edges. Call once per frame. */
	update( dt = 1 / 60 ): void {

		this.frameDelta = dt;
		this.pollGamepad();

		const swap = this.previous;
		this.previous = this.current;
		this.current = swap;
		this.current.clear();

		for ( const action in this.bindings.actions ) {

			const down = this.bindings.actions[ action ].some( ( b ) => this.isBindingDown( b ) );
			this.current.set( action, down );
			if ( down !== ( this.previous.get( action ) ?? false ) ) this.events.emit( 'action', { action, pressed: down } );

		}

		this.tapped.clear();

	}

	/** Call at the end of the frame (InputSystem does this in lateUpdate) to reset per-frame deltas. */
	endFrame(): void {

		this.mouseDX = this.mouseDY = 0;
		this.touchDX = this.touchDY = 0;
		this.wheel = 0;

	}

	private pollGamepad(): void {

		if ( typeof navigator === 'undefined' || ! navigator.getGamepads ) return;
		const pads = navigator.getGamepads();
		let pad: Gamepad | null = null;
		for ( const p of pads ) if ( p && p.connected ) {

			pad = p;
			break;

		}

		if ( ! pad ) {

			this.padButtons.length = 0;
			this.padAxes.length = 0;
			return;

		}

		let active = false;
		this.padButtons.length = pad.buttons.length;
		for ( let i = 0; i < pad.buttons.length; i ++ ) {

			this.padButtons[ i ] = pad.buttons[ i ].value;
			if ( pad.buttons[ i ].pressed ) active = true;

		}

		this.padAxes.length = pad.axes.length;
		for ( let i = 0; i + 1 < pad.axes.length; i += 2 ) {

			const [ x, y ] = applyRadialDeadzone( pad.axes[ i ], pad.axes[ i + 1 ], this.deadzone );
			this.padAxes[ i ] = x;
			this.padAxes[ i + 1 ] = y;
			if ( x !== 0 || y !== 0 ) active = true;

		}

		if ( active ) this.setDevice( 'gamepad' );

	}

	private isBindingDown( binding: Binding ): boolean {

		const sep = binding.indexOf( ':' );
		const kind = binding.slice( 0, sep );
		const value = binding.slice( sep + 1 );
		switch ( kind ) {

			case 'Key': return this.keys.has( value ) || this.tapped.has( binding );
			case 'Mouse': return this.mouseButtons.has( Number( value ) ) || this.tapped.has( binding );
			case 'Pad': return ( this.padButtons[ Number( value ) ] ?? 0 ) > 0.5;
			case 'Touch': return this.virtualButtons.has( value ) || this.tapped.has( binding );
			case 'PadAxis': {

				const dir = value.endsWith( '-' ) ? - 1 : 1;
				const v = this.padAxes[ parseInt( value, 10 ) ] ?? 0;
				return v * dir > 0.5;

			}

			default: return false;

		}

	}

	// ---------------------------------------------------------------- queries

	/** True while any binding of the action is held. */
	isDown( action: string ): boolean {

		if ( ! this.enabled && ! action.startsWith( 'ui' ) && action !== 'pause' ) return false;
		return this.current.get( action ) ?? false;

	}

	/** True only on the frame the action went down. */
	wasPressed( action: string ): boolean {

		return this.isDown( action ) && ! ( this.previous.get( action ) ?? false );

	}

	/** True only on the frame the action went up. */
	wasReleased( action: string ): boolean {

		return ! ( this.current.get( action ) ?? false ) && ( this.previous.get( action ) ?? false );

	}

	/** Axis value in -1..1, combining digital keys, gamepad stick and touch joystick. */
	getAxis( axis: string ): number {

		if ( ! this.enabled ) return 0;
		const b = this.bindings.axes[ axis ];
		if ( ! b ) return 0;
		let v = 0;
		if ( b.positive?.some( ( x ) => this.isBindingDown( x ) ) ) v += 1;
		if ( b.negative?.some( ( x ) => this.isBindingDown( x ) ) ) v -= 1;
		if ( b.pad ) {

			const pv = this.padAxes[ Number( b.pad.split( ':' )[ 1 ] ) ] ?? 0;
			if ( Math.abs( pv ) > Math.abs( v ) ) v = b.invert ? - pv : pv;

		}

		if ( b.touch ) {

			const tv = this.virtualAxes.get( b.touch.split( ':' )[ 1 ] ) ?? 0;
			if ( Math.abs( tv ) > Math.abs( v ) ) v = tv;

		}

		return Math.max( - 1, Math.min( 1, v ) );

	}

	/** Movement vector (x = strafe right, y = forward) clamped to unit length. */
	getMove(): { x: number; y: number } {

		let x = this.getAxis( 'moveX' );
		let y = this.getAxis( 'moveY' );
		const len = Math.hypot( x, y );
		if ( len > 1 ) {

			x /= len;
			y /= len;

		}

		return { x, y };

	}

	/**
	 * Look delta in radians for this frame (yaw, pitch), combining mouse (when pointer-locked),
	 * right stick and touch drag. Positive yaw = turn right, positive pitch = look up.
	 */
	getLook(): { yaw: number; pitch: number } {

		if ( ! this.enabled ) return { yaw: 0, pitch: 0 };
		const sx = this.getAxis( 'lookX' );
		const sy = this.getAxis( 'lookY' );
		let yaw = this.mouseDX * this.mouseSensitivity + this.touchDX * this.touchSensitivity + sx * this.stickSensitivity * this.frameDelta;
		let pitch = this.mouseDY * this.mouseSensitivity + this.touchDY * this.touchSensitivity + sy * this.stickSensitivity * this.frameDelta;
		pitch = this.invertY ? pitch : - pitch;
		yaw = - yaw; // three.js yaw: positive rotates left (counter-clockwise around +Y)
		return { yaw, pitch };

	}

	/** Mouse wheel steps since last frame (+ = scrolled down / zoom out). */
	getWheel(): number {

		return this.enabled ? this.wheel : 0;

	}

	// ---------------------------------------------------------------- rebinding

	setBindings( bindings: InputBindings ): void {

		this.bindings = structuredClone( bindings );
		this.rebuildBoundCodes();

	}

	rebind( action: string, bindings: Binding[] ): void {

		this.bindings.actions[ action ] = bindings;
		this.rebuildBoundCodes();

	}

	/** Resolves on the next key / mouse / pad button press and returns its binding string. */
	captureNextBinding(): Promise<Binding> {

		return new Promise( ( resolve ) => {

			const onKey = ( e: KeyboardEvent ) => finish( `Key:${e.code}`, e );
			const onMouse = ( e: MouseEvent ) => finish( `Mouse:${e.button}`, e );
			let raf = 0;
			const pollPad = () => {

				const pad = navigator.getGamepads?.().find( ( p ) => p?.connected );
				const i = pad ? pad.buttons.findIndex( ( b ) => b.pressed ) : - 1;
				if ( i >= 0 ) return finish( `Pad:${i}` );
				raf = requestAnimationFrame( pollPad );

			};

			const finish = ( b: Binding, e?: Event ) => {

				e?.preventDefault();
				window.removeEventListener( 'keydown', onKey, true );
				window.removeEventListener( 'mousedown', onMouse, true );
				cancelAnimationFrame( raf );
				resolve( b );

			};

			window.addEventListener( 'keydown', onKey, true );
			window.addEventListener( 'mousedown', onMouse, true );
			raf = requestAnimationFrame( pollPad );

		} );

	}

	/** Label of the first binding matching the current device, for UI prompts. */
	labelFor( action: string ): string {

		const list = this.bindings.actions[ action ] ?? [];
		const prefix = this.lastDevice === 'gamepad' ? 'Pad:' : this.lastDevice === 'touch' ? 'Touch:' : 'Key:';
		const pick = list.find( ( b ) => b.startsWith( prefix ) ) ?? list.find( ( b ) => b.startsWith( 'Mouse:' ) ) ?? list[ 0 ];
		return pick ? bindingLabel( pick ) : '?';

	}

	/** Gamepad vibration where supported (Chrome/Edge with dual-rumble pads). */
	rumble( durationMs = 150, strong = 0.6, weak = 0.4 ): void {

		const pad = navigator.getGamepads?.().find( ( p ) => p?.connected ) as ( Gamepad & { vibrationActuator?: { playEffect?: ( t: string, p: object ) => Promise<unknown> } } ) | undefined;
		pad?.vibrationActuator?.playEffect?.( 'dual-rumble', { duration: durationMs, strongMagnitude: strong, weakMagnitude: weak } ).catch( () => {} );

	}

	private rebuildBoundCodes(): void {

		this.boundCodes.clear();
		const add = ( b: string ) => {

			if ( b.startsWith( 'Key:' ) ) this.boundCodes.add( b.slice( 4 ) );

		};

		for ( const list of Object.values( this.bindings.actions ) ) list.forEach( add );
		for ( const axis of Object.values( this.bindings.axes ) ) {

			axis.positive?.forEach( add );
			axis.negative?.forEach( add );

		}

	}

	dispose(): void {

		this.detach();
		this.events.clear();

	}

}

function isTypingTarget( target: EventTarget | null ): boolean {

	const el = target as HTMLElement | null;
	if ( ! el || ! el.tagName ) return false;
	return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;

}

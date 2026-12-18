/**
 * Bindings are plain strings so they can be saved, displayed and rebound easily:
 *
 * - `Key:<KeyboardEvent.code>`   e.g. `Key:KeyW`, `Key:Space`, `Key:ShiftLeft`
 * - `Mouse:<button>`             0 = left, 1 = middle, 2 = right
 * - `Pad:<button>`               W3C "standard" gamepad button index (0 = A / Cross)
 * - `PadAxis:<index>[+|-]`       a stick axis used as a digital button past 0.5 (e.g. `PadAxis:1-`)
 * - `Touch:<id>`                 a virtual on-screen button registered by TouchControls
 */
export type Binding = string;

export interface AxisBinding {
	/** Digital inputs that push the axis to +1. */
	positive?: Binding[];
	/** Digital inputs that push the axis to -1. */
	negative?: Binding[];
	/** Analog gamepad axis, e.g. `PadAxis:0`. */
	pad?: string;
	/** Analog virtual axis written by TouchControls, e.g. `TouchAxis:moveX`. */
	touch?: string;
	invert?: boolean;
}

export interface InputBindings {
	actions: Record<string, Binding[]>;
	axes: Record<string, AxisBinding>;
}

/** W3C standard gamepad mapping button indices. */
export const PadButton = {
	A: 0, B: 1, X: 2, Y: 3,
	LB: 4, RB: 5, LT: 6, RT: 7,
	Select: 8, Start: 9, LStick: 10, RStick: 11,
	Up: 12, Down: 13, Left: 14, Right: 15, Home: 16
} as const;

/** Sensible defaults for a 3D action/adventure game. Copy and modify per game. */
export const DEFAULT_BINDINGS: InputBindings = {
	actions: {
		jump: [ 'Key:Space', 'Pad:0', 'Touch:jump' ],
		sprint: [ 'Key:ShiftLeft', 'Key:ShiftRight', 'Pad:10', 'Touch:sprint' ],
		crouch: [ 'Key:KeyC', 'Key:ControlLeft', 'Pad:11', 'Touch:crouch' ],
		interact: [ 'Key:KeyE', 'Key:KeyF', 'Pad:2', 'Touch:interact' ],
		attack: [ 'Mouse:0', 'Pad:7', 'Touch:attack' ],
		aim: [ 'Mouse:2', 'Pad:6' ],
		reload: [ 'Key:KeyR', 'Pad:3' ],
		inventory: [ 'Key:KeyI', 'Key:Tab', 'Pad:8', 'Touch:inventory' ],
		toggleCamera: [ 'Key:KeyV', 'Pad:5', 'Touch:camera' ],
		pause: [ 'Key:Escape', 'Key:KeyP', 'Pad:9', 'Touch:pause' ],
		// UI navigation
		uiUp: [ 'Key:ArrowUp', 'Pad:12', 'PadAxis:1-' ],
		uiDown: [ 'Key:ArrowDown', 'Pad:13', 'PadAxis:1+' ],
		uiLeft: [ 'Key:ArrowLeft', 'Pad:14', 'PadAxis:0-' ],
		uiRight: [ 'Key:ArrowRight', 'Pad:15', 'PadAxis:0+' ],
		uiConfirm: [ 'Key:Enter', 'Pad:0' ],
		uiBack: [ 'Key:Escape', 'Pad:1' ],
		hotbar1: [ 'Key:Digit1' ], hotbar2: [ 'Key:Digit2' ], hotbar3: [ 'Key:Digit3' ], hotbar4: [ 'Key:Digit4' ]
	},
	axes: {
		moveX: { positive: [ 'Key:KeyD', 'Key:ArrowRight' ], negative: [ 'Key:KeyA', 'Key:ArrowLeft' ], pad: 'PadAxis:0', touch: 'TouchAxis:moveX' },
		moveY: { positive: [ 'Key:KeyW', 'Key:ArrowUp' ], negative: [ 'Key:KeyS', 'Key:ArrowDown' ], pad: 'PadAxis:1', touch: 'TouchAxis:moveY', invert: true },
		lookX: { pad: 'PadAxis:2' },
		lookY: { pad: 'PadAxis:3' }
	}
};

/** Human friendly label for UI prompts ("Press [E] to open"). */
export function bindingLabel( binding: Binding ): string {

	const [ kind, value = '' ] = binding.split( ':' );
	switch ( kind ) {

		case 'Key':
			if ( value.startsWith( 'Key' ) ) return value.slice( 3 );
			if ( value.startsWith( 'Digit' ) ) return value.slice( 5 );
			return value.replace( /(Left|Right)$/, '' );
		case 'Mouse': return [ 'LMB', 'MMB', 'RMB' ][ Number( value ) ] ?? `Mouse${value}`;
		case 'Pad': {

			const names = [ 'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Select', 'Start', 'L3', 'R3', 'D-Up', 'D-Down', 'D-Left', 'D-Right', 'Home' ];
			return names[ Number( value ) ] ?? `Button${value}`;

		}

		case 'Touch': return value;
		default: return binding;

	}

}

/** Radial dead zone with rescaling so output still spans 0..1. */
export function applyRadialDeadzone( x: number, y: number, deadzone: number ): [ number, number ] {

	const mag = Math.hypot( x, y );
	if ( mag < deadzone ) return [ 0, 0 ];
	const scaled = Math.min( 1, ( mag - deadzone ) / ( 1 - deadzone ) );
	return [ ( x / mag ) * scaled, ( y / mag ) * scaled ];

}

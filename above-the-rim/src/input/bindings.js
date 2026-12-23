// Default controls. `code` values are physical keys, so the layout works on any keyboard.

export const ACTIONS = {
	shoot: { label: 'Shoot (hold, release at the top)', short: 'Shoot' },
	pass: { label: 'Pass, or call for the ball', short: 'Pass' },
	bounce: { label: 'Bounce pass', short: 'Bounce' },
	lob: { label: 'Lob pass', short: 'Lob' },
	sprint: { label: 'Sprint', short: 'Sprint' },
	stance: { label: 'Defensive stance, or post up', short: 'Stance' },
	jump: { label: 'Jump and rebound', short: 'Jump' },
	block: { label: 'Block or contest', short: 'Block' },
	steal: { label: 'Steal', short: 'Steal' },
	screen: { label: 'Call for or set a screen', short: 'Screen' },
	switchPlayer: { label: 'Switch defender', short: 'Switch' },
	crossover: { label: 'Crossover', short: 'Cross' },
	hesitation: { label: 'Hesitation', short: 'Hesi' },
	behind: { label: 'Behind the back', short: 'Behind' },
	between: { label: 'Between the legs', short: 'Between' },
	spin: { label: 'Spin move', short: 'Spin' },
	stepback: { label: 'Step-back', short: 'Step-back' },
	camera: { label: 'Change camera', short: 'Camera' },
	replay: { label: 'Instant replay', short: 'Replay' },
	pause: { label: 'Pause', short: 'Pause' }
};

export const MOVE_ACTIONS = [ 'crossover', 'hesitation', 'behind', 'between', 'spin', 'stepback' ];

export const KEYS = {
	KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
	ShiftLeft: 'sprint', ShiftRight: 'sprint', KeyQ: 'stance',
	Space: 'shoot', KeyE: 'pass', KeyX: 'bounce', KeyZ: 'lob', Tab: 'switchPlayer',
	KeyR: 'jump', KeyG: 'block', KeyF: 'steal', KeyT: 'screen',
	KeyJ: 'crossover', KeyK: 'hesitation', KeyL: 'behind', KeyU: 'between', KeyI: 'stepback', KeyO: 'spin',
	ArrowLeft: 'crossover', ArrowRight: 'crossover', ArrowUp: 'hesitation', ArrowDown: 'stepback',
	KeyV: 'camera', KeyB: 'replay', Escape: 'pause', KeyP: 'pause'
};

/** Standard gamepad button indices. */
export const PAD = {
	0: 'pass', 1: 'block', 2: 'shoot', 3: 'jump', 4: 'screen', 5: 'steal', 6: 'stance', 7: 'sprint', 8: 'replay', 9: 'pause', 10: 'lob', 11: 'spin', 12: 'camera'
};

/** What to print on prompts for each device. */
export const PROMPTS = {
	keyboard: {
		move: 'W A S D', shoot: 'Space', pass: 'E', bounce: 'X', lob: 'Z', sprint: 'Shift', stance: 'Q', jump: 'R', block: 'G', steal: 'F', screen: 'T', switchPlayer: 'E or Tab',
		crossover: 'J or ← →', hesitation: 'K or ↑', behind: 'L', between: 'U', spin: 'O', stepback: 'I or ↓', camera: 'V', replay: 'B', pause: 'Esc'
	},
	mouse: { shoot: 'Left button', pass: 'Right button', camera: 'Wheel to zoom, middle drag to orbit' },
	gamepad: {
		move: 'Left stick', shoot: 'X / Square', pass: 'A / Cross', bounce: 'LT + A', lob: 'Left stick click', sprint: 'RT', stance: 'LT', jump: 'Y / Triangle', block: 'B / Circle', steal: 'RB', screen: 'LB', switchPlayer: 'A / Cross',
		crossover: 'Right stick left or right', hesitation: 'Right stick up', behind: 'Right stick down and across', between: 'Right stick up and across', spin: 'Right stick click', stepback: 'Right stick down',
		camera: 'D-pad up', replay: 'Back', pause: 'Start'
	},
	touch: {
		move: 'Left thumb', shoot: 'Shoot', pass: 'Pass', bounce: '', lob: 'Lob', sprint: 'Push past the ring', stance: 'Stance', jump: 'Jump', block: 'Block', steal: 'Steal', screen: 'Screen', switchPlayer: 'Switch',
		crossover: 'Swipe across', hesitation: 'Swipe up', behind: 'Swipe down and across', between: 'Swipe up and across', spin: 'Tap the pad', stepback: 'Swipe down', camera: 'Pause, Settings', replay: 'Pause, Instant replay', pause: 'Top right button'
	}
};

/**
 * Dribble move for a flick. `x` is right and `y` is up, both - 1 to 1.
 *
 * @param {number} x
 * @param {number} y
 * @return {string}
 */
export function flickMove( x, y ) {

	const a = Math.atan2( y, Math.abs( x ) ) * 180 / Math.PI; // 90 up, 0 across, - 90 down
	if ( a > 66 ) return 'hesitation';
	if ( a > 26 ) return 'between';
	if ( a > - 26 ) return 'crossover';
	if ( a > - 66 ) return 'behind';
	return 'stepback';

}

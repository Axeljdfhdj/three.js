import { KEYS, MOVE_ACTIONS, PAD, flickMove } from './bindings.js';

const BUFFER = 0.28; // seconds a press waits for the current action to finish
const PRESSES = [ 'shoot', 'pass', 'jump', 'block', 'steal', 'screen' ];
const _dir = { x: 0, z: 0 };

/**
 * Collects keyboard, mouse, gamepad and touch into one set of named actions and
 * writes them to the controlled player's intent. Everything arrives as `press`
 * and `release`, so taps shorter than a frame are never lost.
 */
export class Input {

	/**
	 * @param {HTMLElement} surface - Element that receives mouse play.
	 */
	constructor( surface ) {

		this.surface = surface;
		this.down = new Set();
		this.queued = new Map(); // action -> time of the press
		this.listeners = new Set();
		this.device = 'keyboard';
		this.enabled = false; // true while a match accepts play input
		this.touch = null; // { x, y, sprint } from the virtual stick
		this.stick = { x: 0, y: 0 };
		this.orbit = { x: 0, y: 0, zoom: 0 };
		this.padButtons = new Array( 17 ).fill( false );
		this.flick = false;
		this.nav = { next: 0, held: 0 };
		this.styled = 0; // seconds left for an explicit pass style
		this.time = 0;
		this.assisted = false;
		this.padIndex = - 1;
		this.listen();

	}

	/** Subscribes to edges: fn( action, pressed, device ). Returning true consumes the press. */
	on( fn ) {

		this.listeners.add( fn );
		return () => this.listeners.delete( fn );

	}

	listen() {

		const keys = new Map();

		window.addEventListener( 'keydown', e => {

			if ( e.ctrlKey || e.metaKey || e.altKey ) return;
			const typing = e.target instanceof HTMLElement && e.target.matches( 'input, textarea, select' );
			if ( typing && e.code !== 'Escape' ) return;
			const action = KEYS[ e.code ];
			if ( ! action ) return;
			if ( this.enabled || action === 'pause' ) e.preventDefault();
			if ( e.repeat || keys.has( e.code ) ) return;
			keys.set( e.code, action );
			this.use( 'keyboard' );
			this.press( action, 'keyboard' );

		} );
		window.addEventListener( 'keyup', e => {

			const action = keys.get( e.code );
			if ( ! action ) return;
			keys.delete( e.code );
			for ( const other of keys.values() ) if ( other === action ) return;
			this.release( action );

		} );
		window.addEventListener( 'blur', () => {

			keys.clear();
			this.clear();

		} );

		const s = this.surface;
		let drag = null;
		s.addEventListener( 'contextmenu', e => e.preventDefault() );
		s.addEventListener( 'pointerdown', e => {

			if ( e.pointerType !== 'mouse' ) return;
			if ( ! this.enabled || e.button === 1 ) {

				drag = { x: e.clientX, y: e.clientY };
				s.setPointerCapture( e.pointerId );
				e.preventDefault();
				return;

			}

			this.use( 'keyboard' );
			this.press( e.button === 2 ? 'pass' : 'shoot', 'mouse' );

		} );
		window.addEventListener( 'pointerup', e => {

			if ( e.pointerType !== 'mouse' ) return;
			drag = null;
			this.release( e.button === 2 ? 'pass' : 'shoot' );

		} );
		s.addEventListener( 'pointermove', e => {

			if ( ! drag ) return;
			this.orbit.x -= ( e.clientX - drag.x ) * 0.006;
			this.orbit.y += ( e.clientY - drag.y ) * 0.005;
			drag.x = e.clientX;
			drag.y = e.clientY;

		} );
		s.addEventListener( 'wheel', e => {

			e.preventDefault();
			this.orbit.zoom += Math.sign( e.deltaY ) * 0.07;

		}, { passive: false } );

	}

	use( device ) {

		if ( this.device === device ) return;
		this.device = device;
		for ( const fn of this.listeners ) fn( 'device', true, device );

	}

	press( action, device ) {

		this.down.add( action );
		for ( const fn of this.listeners ) if ( fn( action, true, device ) ) return;
		this.queued.set( action, this.time );

	}

	release( action ) {

		if ( ! this.down.delete( action ) ) return;
		for ( const fn of this.listeners ) fn( action, false, this.device );

	}

	/** Forgets everything held, for example when a menu opens. */
	clear() {

		this.down.clear();
		this.queued.clear();
		this.stick.x = this.stick.y = 0;
		if ( this.touch ) this.touch.x = this.touch.y = 0;

	}

	/** Reads the gamepad once per displayed frame. */
	poll( dt ) {

		this.time += dt;
		const pads = navigator.getGamepads ? navigator.getGamepads() : [];
		let pad = null;
		for ( const p of pads ) if ( p && p.connected && ( p.index === this.padIndex || ! pad ) ) pad = p;

		if ( ! pad ) {

			if ( this.padIndex >= 0 ) {

				this.padIndex = - 1;
				this.stick.x = this.stick.y = 0;
				this.padButtons.fill( false );
				for ( const fn of this.listeners ) fn( 'padlost', true, 'gamepad' );

			}

			return;

		}

		this.padIndex = pad.index;

		for ( let i = 0; i < this.padButtons.length; i ++ ) {

			const b = pad.buttons[ i ], on = !! b && ( b.pressed || b.value > 0.35 );
			if ( on === this.padButtons[ i ] ) continue;
			this.padButtons[ i ] = on;
			this.use( 'gamepad' );
			let action = PAD[ i ];
			if ( on && action === 'pass' && this.enabled && this.padButtons[ 6 ] ) action = 'bounce';
			if ( ! action ) continue;
			if ( on ) this.press( action, 'gamepad' );
			else {

				this.release( action );
				if ( action === 'pass' ) this.release( 'bounce' );

			}

		}

		const ax = pad.axes[ 0 ] || 0, ay = pad.axes[ 1 ] || 0, l = Math.hypot( ax, ay );

		if ( l > 0.18 ) {

			const k = Math.min( 1, ( l - 0.18 ) / 0.72 ) / l;
			this.stick.x = ax * k;
			this.stick.y = - ay * k;
			this.use( 'gamepad' );

		} else this.stick.x = this.stick.y = 0;

		const rx = pad.axes[ 2 ] || 0, ry = pad.axes[ 3 ] || 0, r = Math.hypot( rx, ry );

		if ( r > 0.7 && ! this.flick ) {

			this.flick = true;
			this.use( 'gamepad' );
			const m = flickMove( rx, - ry );
			this.press( m, 'gamepad' );
			this.release( m );

		} else if ( r < 0.35 ) this.flick = false;

		// D-pad left and right orbit during play
		if ( this.enabled ) {

			if ( this.padButtons[ 14 ] ) this.orbit.x -= dt * 1.4;
			if ( this.padButtons[ 15 ] ) this.orbit.x += dt * 1.4;
			if ( this.padButtons[ 13 ] ) this.orbit.zoom += dt * 0.6;

		}

		this.navigate( dt );

	}

	/** Turns the stick and D-pad into repeated menu steps. */
	navigate( dt ) {

		if ( this.enabled ) return;
		const b = this.padButtons;
		const x = b[ 14 ] ? - 1 : b[ 15 ] ? 1 : Math.abs( this.stick.x ) > 0.6 ? Math.sign( this.stick.x ) : 0;
		const y = b[ 12 ] ? - 1 : b[ 13 ] ? 1 : Math.abs( this.stick.y ) > 0.6 ? - Math.sign( this.stick.y ) : 0;
		const n = this.nav;

		if ( x === 0 && y === 0 ) {

			n.next = 0;
			n.held = 0;
			return;

		}

		n.next -= dt;
		if ( n.next > 0 ) return;
		n.next = n.held ? 0.13 : 0.34;
		n.held = 1;
		for ( const fn of this.listeners ) fn( y ? ( y < 0 ? 'navUp' : 'navDown' ) : x < 0 ? 'navLeft' : 'navRight', true, 'gamepad' );

	}

	axis( out ) {

		const d = this.down;
		let x = ( d.has( 'right' ) ? 1 : 0 ) - ( d.has( 'left' ) ? 1 : 0 );
		let y = ( d.has( 'up' ) ? 1 : 0 ) - ( d.has( 'down' ) ? 1 : 0 );
		const l = Math.hypot( x, y );
		if ( l > 1 ) {

			x /= l;
			y /= l;

		}

		if ( l === 0 ) {

			x = this.stick.x;
			y = this.stick.y;
			if ( this.touch && Math.hypot( this.touch.x, this.touch.y ) > 0.12 ) {

				x = this.touch.x;
				y = this.touch.y;

			}

		}

		out.x = x;
		out.y = y;
		return out;

	}

	/** True when the action is held or was pressed since it was last read. */
	wants( action ) {

		return this.queued.has( action ) && this.time - this.queued.get( action ) < BUFFER;

	}

	take( action ) {

		const yes = this.wants( action );
		this.queued.delete( action );
		return yes;

	}

	/**
	 * Writes one simulation step of intent for the controlled player.
	 *
	 * @param {Object} match
	 * @param {Object} rig - Camera rig, for camera relative movement.
	 */
	apply( match, rig ) {

		const p = match.user;
		if ( ! p ) return;
		const it = p.intent, d = this.down, hasBall = match.ball.holder === p;
		const defending = match.offense !== p.team;
		this.axis( _axis );
		rig.toWorld( _axis.x, _axis.y, _dir );
		it.mx = _dir.x;
		it.mz = _dir.z;
		it.sprint = d.has( 'sprint' ) || !! ( this.touch && this.touch.sprint );
		it.stance = d.has( 'stance' );
		it.autoRelease = this.assisted;
		it.face = false;
		it.passTarget = - 1;

		// Shoot doubles as a contest without the ball, pass as a switch on defense.
		if ( ! hasBall && this.wants( 'shoot' ) && ! ( p.action && p.action.type === 'shot' ) ) {

			this.alias( 'shoot', match.ball.state === 'loose' || ( match.shot && match.shot.t > 0.35 ) ? 'jump' : defending ? 'block' : null );

		}

		if ( defending && this.wants( 'pass' ) && ! hasBall ) {

			this.queued.delete( 'pass' );
			this.alias( 'pass', 'switchPlayer' );

		}

		if ( this.take( 'switchPlayer' ) && defending ) match.cycleUser();

		for ( const style of [ 'bounce', 'lob' ] ) if ( this.wants( style ) ) {

			it.passStyle = style;
			this.alias( style, 'pass' );
			this.styled = 0.4;

		}

		if ( this.styled > 0 ) this.styled -= 1 / 60;
		else it.passStyle = null;

		const busy = p.action !== null;

		for ( const k of PRESSES ) {

			const shooting = k === 'shoot' && busy && p.action.type === 'shot';

			if ( shooting ) {

				it.shoot = d.has( 'shoot' );
				this.queued.delete( 'shoot' );

			} else if ( busy ) {

				it[ k ] = false; // keep the press buffered until the player is free

			} else if ( this.take( k ) ) {

				it[ k ] = true;
				p.prevIntent[ k ] = false;

			} else it[ k ] = k === 'shoot' && d.has( k ) && p.prevIntent.shoot;

		}

		for ( const m of MOVE_ACTIONS ) if ( this.wants( m ) ) {

			if ( ! busy || p.action.type === 'move' ) {

				if ( ! busy ) this.queued.delete( m );
				it.move = m;

			}

		}

		if ( ! hasBall ) it.move = null;

	}

	alias( from, to ) {

		const t = this.queued.has( from ) ? this.queued.get( from ) : this.time;
		this.queued.delete( from );
		if ( to ) this.queued.set( to, t );

	}

	/** Rumble on controllers and phones that support it. */
	buzz( strength, seconds ) {

		if ( this.device === 'gamepad' && this.padIndex >= 0 ) {

			const pad = navigator.getGamepads()[ this.padIndex ], act = pad && pad.vibrationActuator;
			if ( act && act.playEffect ) act.playEffect( 'dual-rumble', { duration: seconds * 1000, strongMagnitude: strength, weakMagnitude: strength * 0.6 } ).catch( () => {} );

		} else if ( this.device === 'touch' && navigator.vibrate ) navigator.vibrate( Math.round( seconds * 1000 * strength ) );

	}

}

const _axis = { x: 0, y: 0 };

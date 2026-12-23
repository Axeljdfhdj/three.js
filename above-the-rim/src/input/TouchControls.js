import { flickMove } from './bindings.js';

const TEAM_ONLY = [ 'pass', 'lob', 'screen', 'switchPlayer' ];
const RADIUS = 58; // px from the stick centre to its ring

/**
 * On-screen controls: a floating stick under the left thumb, buttons and a swipe
 * pad under the right. Buttons relabel themselves for offense and defense.
 */
export class TouchControls {

	constructor( root, input ) {

		this.root = root;
		this.input = input;
		this.situation = '';
		this.state = { x: 0, y: 0, sprint: false };
		input.touch = this.state;
		this.buttons = {};
		this.build();

	}

	static supported() {

		return window.matchMedia( '(pointer: coarse)' ).matches || navigator.maxTouchPoints > 0 && window.matchMedia( '(hover: none)' ).matches;

	}

	build() {

		this.root.innerHTML = `
			<div class="t-zone" data-zone="stick"></div>
			<div class="t-stick"><i></i></div>
			<div class="t-pad" data-pad><span></span></div>
			<div class="t-buttons"></div>`;
		this.zone = this.root.querySelector( '[data-zone]' );
		this.stick = this.root.querySelector( '.t-stick' );
		this.knob = this.stick.querySelector( 'i' );
		this.pad = this.root.querySelector( '[data-pad]' );
		this.padLabel = this.pad.querySelector( 'span' );
		const holder = this.root.querySelector( '.t-buttons' );

		for ( const slot of [ 'main', 'second', 'third', 'fourth', 'fifth' ] ) {

			const b = document.createElement( 'button' );
			b.type = 'button';
			b.className = `t-button t-${ slot }`;
			b.tabIndex = - 1;
			holder.append( b );
			this.buttons[ slot ] = b;
			let held = null;
			const end = () => {

				if ( held ) this.input.release( held );
				held = null;
				b.classList.remove( 'on' );

			};

			b.addEventListener( 'pointerdown', e => {

				e.preventDefault();
				b.setPointerCapture( e.pointerId );
				this.input.use( 'touch' );
				held = b.dataset.action;
				b.classList.add( 'on' );
				this.input.press( held, 'touch' );

			} );
			b.addEventListener( 'pointerup', end );
			b.addEventListener( 'pointercancel', end );
			b.addEventListener( 'contextmenu', e => e.preventDefault() );

		}

		this.bindStick();
		this.bindPad();
		this.setSituation( 'ball' );

	}

	bindStick() {

		let id = null, cx = 0, cy = 0;
		const rest = () => {

			id = null;
			this.state.x = this.state.y = 0;
			this.state.sprint = false;
			this.stick.classList.remove( 'on', 'sprint' );
			this.stick.style.removeProperty( 'left' );
			this.stick.style.removeProperty( 'top' );
			this.knob.style.transform = '';

		};

		this.zone.addEventListener( 'pointerdown', e => {

			if ( id !== null ) return;
			e.preventDefault();
			id = e.pointerId;
			this.zone.setPointerCapture( id );
			this.input.use( 'touch' );
			const r = this.root.getBoundingClientRect();
			cx = e.clientX;
			cy = e.clientY;
			this.stick.style.left = `${ cx - r.left }px`;
			this.stick.style.top = `${ cy - r.top }px`;
			this.stick.classList.add( 'on' );

		} );
		this.zone.addEventListener( 'pointermove', e => {

			if ( e.pointerId !== id ) return;
			const dx = e.clientX - cx, dy = e.clientY - cy, d = Math.hypot( dx, dy );
			const k = d > 0 ? Math.min( 1, d / RADIUS ) / d : 0;
			this.state.x = dx * k;
			this.state.y = - dy * k;
			this.state.sprint = d > RADIUS * 1.12;
			this.stick.classList.toggle( 'sprint', this.state.sprint );
			const shown = d > 0 ? Math.min( d, RADIUS * 1.25 ) / d : 0;
			this.knob.style.transform = `translate(${ dx * shown }px, ${ dy * shown }px)`;

		} );
		this.zone.addEventListener( 'pointerup', e => e.pointerId === id && rest() );
		this.zone.addEventListener( 'pointercancel', e => e.pointerId === id && rest() );

	}

	bindPad() {

		let start = null;
		const fire = action => {

			this.input.press( action, 'touch' );
			this.input.release( action );
			this.pad.classList.add( 'on' );
			setTimeout( () => this.pad.classList.remove( 'on' ), 140 );

		};

		this.pad.addEventListener( 'pointerdown', e => {

			e.preventDefault();
			this.pad.setPointerCapture( e.pointerId );
			this.input.use( 'touch' );
			start = { x: e.clientX, y: e.clientY, fired: false };

		} );
		this.pad.addEventListener( 'pointermove', e => {

			if ( ! start || start.fired ) return;
			const dx = e.clientX - start.x, dy = e.clientY - start.y;
			if ( Math.hypot( dx, dy ) < 26 ) return;
			start.fired = true;
			fire( flickMove( dx, - dy ) );

		} );
		this.pad.addEventListener( 'pointerup', () => {

			if ( start && ! start.fired ) fire( 'spin' );
			start = null;

		} );
		this.pad.addEventListener( 'pointercancel', () => start = null );

	}

	/**
	 * Relabels the buttons.
	 *
	 * @param {string} s - 'ball', 'offball', 'defense' or 'shoot'.
	 */
	setSituation( s, alone = false ) {

		const key = s + alone;
		if ( key === this.situation ) return;
		this.situation = key;
		const layout = {
			ball: [[ 'shoot', 'Shoot' ], [ 'pass', 'Pass' ], [ 'screen', 'Screen' ], [ 'stance', 'Post' ], [ 'lob', 'Lob' ]],
			offball: [[ 'jump', 'Jump' ], [ 'pass', 'Call' ], [ 'screen', 'Screen' ], [ 'stance', 'Set' ], null ],
			defense: [[ 'block', 'Block' ], [ 'steal', 'Steal' ], [ 'jump', 'Jump' ], [ 'stance', 'Stance' ], [ 'switchPlayer', 'Switch' ]],
			shoot: [[ 'shoot', 'Shoot' ], null, null, null, null ]
		}[ s ];

		Object.values( this.buttons ).forEach( ( b, i ) => {

			const spec = layout[ i ];
			b.hidden = ! spec || alone && TEAM_ONLY.includes( spec[ 0 ] );
			if ( ! spec ) return;
			b.textContent = spec[ 1 ];
			if ( b.dataset.action === spec[ 0 ] ) return;
			// A held button keeps its meaning until it is let go.
			if ( b.classList.contains( 'on' ) && b.dataset.action ) this.input.release( b.dataset.action );
			b.dataset.action = spec[ 0 ];

		} );

		this.pad.hidden = s !== 'ball';
		this.padLabel.textContent = 'Handles';

	}

	update( match ) {

		const u = match.user;
		if ( ! u ) return;
		const has = match.ball.holder === u;
		const contest = match.config.mode === 'contest' || match.rules.isFreeThrow( u );
		this.setSituation( contest ? 'shoot' : has ? 'ball' : match.offense === u.team ? 'offball' : 'defense', match.teams[ u.team ].players.length < 2 );

	}

}

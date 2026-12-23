import { h } from './dom.js';
import { moveFocus, nudge } from './focus.js';
import { home, quick, shooting, academy } from './screens/play.js';
import { creator } from './screens/creator.js';
import { career } from './screens/career.js';
import { contest, controls, pause, records, results, settings } from './screens/info.js';

const SCREENS = { home, quick, shooting, academy, creator, career, contest, controls, pause, records, results, settings };

/** Menu stack. Each screen is a function ( app, params, screens ) that returns an element. */
export class Screens {

	constructor( root, app ) {

		this.root = root;
		this.app = app;
		this.stack = [];
		this.current = null;

		window.addEventListener( 'keydown', e => {

			if ( ! this.current ) return;
			const step = { ArrowUp: [ 0, - 1 ], ArrowDown: [ 0, 1 ], ArrowLeft: [ - 1, 0 ], ArrowRight: [ 1, 0 ] }[ e.code ];
			if ( ! step || e.target instanceof HTMLInputElement && e.target.type === 'text' ) return;
			e.preventDefault();
			this.move( step[ 0 ], step[ 1 ] );

		} );
		window.addEventListener( 'resize', () => this.frameHero() );
		root.addEventListener( 'click', e => {

			if ( e.target.closest( 'button' ) ) this.app.audio.play( e.target.closest( '.back' ) ? 'uiBack' : 'uiAccept', { gain: 0.35, steady: true } );

		} );

	}

	/** Opens a screen on top of the current one. */
	open( name, params = {} ) {

		this.stack.push( { name, params } );
		this.show();

	}

	/** Replaces the whole stack with home and, if different, one more screen. */
	reset( name ) {

		this.stack = [ { name: 'home', params: {} } ];
		if ( name !== 'home' ) this.stack.push( { name, params: {} } );
		this.show();

	}

	/** Re-renders in place, keeping scroll and focus where possible. */
	refresh() {

		const panel = this.root.querySelector( '.body' ), top = panel ? panel.scrollTop : 0;
		const active = document.activeElement, key = active && active.dataset ? active.dataset.key : null;
		this.show( false );
		const next = this.root.querySelector( '.body' );
		if ( next ) next.scrollTop = top;
		if ( key ) {

			const e = this.root.querySelector( `[data-key="${ key }"]` );
			if ( e ) e.focus();

		}

	}

	show( animate = true ) {

		const top = this.stack[ this.stack.length - 1 ];
		const made = SCREENS[ top.name ]( this.app, top.params, this ), el = made.classList.contains( 'panel' ) ? h( 'div', null, made ) : made;
		el.classList.add( 'screen', `s-${ top.name }` );
		if ( ! animate ) el.classList.add( 'still' );
		this.current = top;
		this.root.replaceChildren( el );
		this.root.hidden = false;
		document.body.classList.add( 'in-menu' );
		this.frameHero( el );
		const first = el.querySelector( '[data-first]' ) || el.querySelector( 'button' );
		if ( animate && first ) first.focus( { preventScroll: true, focusVisible: this.app.input.device === 'gamepad' } );

	}

	/** Tells the camera behind the menu which part of the window is free. */
	frameHero( el = this.root ) {

		const b = this.app.backdrop, panel = el.querySelector( '.panel' );
		if ( ! b || b.kind !== 'hero' || ! panel ) return;
		const side = el.querySelector( '.build' ), w = window.innerWidth, a = panel.getBoundingClientRect(), z = side ? side.getBoundingClientRect() : null;
		b.focus = a.width > w * 0.8 ? 0 : ( a.right + ( z && z.width ? z.left : w ) ) / w - 1;

	}

	async back() {

		const top = this.stack[ this.stack.length - 1 ];
		if ( ! top ) return;
		if ( top.name === 'pause' ) return this.app.resume();
		if ( top.params.leave ) return top.params.leave();
		if ( this.stack.length < 2 ) return;
		this.stack.pop();
		// Hero screens change the scene behind the menu.
		if ( ! this.app.session && ( top.name === 'creator' || top.name === 'career' ) && this.stack[ this.stack.length - 1 ].name === 'home' ) await this.app.showAttract();
		this.show();

	}

	close() {

		this.stack = [];
		this.current = null;
		this.root.hidden = true;
		document.body.classList.remove( 'in-menu' );
		this.root.replaceChildren();

	}

	move( dx, dy ) {

		if ( nudge( document.activeElement, dx ) ) return;
		if ( moveFocus( this.root, dx, dy ) ) this.app.audio.play( 'uiMove', { gain: 0.25, steady: true } );

	}

	/** Gamepad and escape handling while a menu is open. */
	input( action, device ) {

		if ( ! this.current ) return false;
		if ( action === 'pause' ) {

			if ( device === 'gamepad' && this.current.name !== 'pause' ) return true;
			this.back();
			return true;

		}

		if ( device !== 'gamepad' ) return true;

		switch ( action ) {

			case 'navUp': this.move( 0, - 1 ); break;
			case 'navDown': this.move( 0, 1 ); break;
			case 'navLeft': this.move( - 1, 0 ); break;
			case 'navRight': this.move( 1, 0 ); break;
			case 'pass':
				if ( this.root.contains( document.activeElement ) ) document.activeElement.click();
				else moveFocus( this.root, 0, 1 );
				break;
			case 'block': this.back(); break;

		}

		return true;

	}

}

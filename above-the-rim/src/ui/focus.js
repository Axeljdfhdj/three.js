const FOCUSABLE = 'button:not([disabled]):not([hidden]), input:not([disabled]), select, [tabindex="0"], a[href]';

/** Moves focus to the nearest control in a direction, for gamepads and arrow keys. */
export function moveFocus( root, dx, dy ) {

	const list = [ ...root.querySelectorAll( FOCUSABLE ) ].filter( e => e.offsetParent !== null && getComputedStyle( e ).visibility !== 'hidden' );
	if ( ! list.length ) return null;
	const now = document.activeElement;

	if ( ! list.includes( now ) ) {

		const first = root.querySelector( '[data-first]' );
		( list.includes( first ) ? first : list[ 0 ] ).focus();
		return document.activeElement;

	}

	const a = now.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
	let best = null, bs = Infinity;

	for ( const e of list ) {

		if ( e === now ) continue;
		const r = e.getBoundingClientRect(), x = r.left + r.width / 2 - ax, y = r.top + r.height / 2 - ay;
		// Use edge distance along the travel axis so wide controls behave.
		const along = dx ? ( dx > 0 ? r.left - a.right : a.left - r.right ) : dy > 0 ? r.top - a.bottom : a.top - r.bottom;
		if ( along < - 6 || ( dx ? x * dx : y * dy ) <= 0 ) continue;
		const gap = dx ? Math.max( 0, Math.max( r.top - a.bottom, a.top - r.bottom ) ) : Math.max( 0, Math.max( r.left - a.right, a.left - r.right ) );
		const score = Math.max( 0, along ) + gap * 2.6 + ( dx ? Math.abs( y ) : Math.abs( x ) ) * 0.12;

		if ( score < bs ) {

			bs = score;
			best = e;

		}

	}

	if ( best ) {

		best.focus( { focusVisible: true } );
		best.scrollIntoView( { block: 'nearest', inline: 'nearest' } );

	}

	return best;

}

/** Changes a slider or select with left and right. Returns true when it handled the step. */
export function nudge( el, dx ) {

	if ( ! el || ! dx ) return false;

	if ( el.matches( 'input[type="range"]' ) ) {

		if ( dx > 0 ) el.stepUp();
		else el.stepDown();
		el.dispatchEvent( new Event( 'input', { bubbles: true } ) );
		el.dispatchEvent( new Event( 'change', { bubbles: true } ) );
		return true;

	}

	if ( el.matches( 'select' ) ) {

		const i = el.selectedIndex + dx;

		if ( i >= 0 && i < el.options.length ) {

			el.selectedIndex = i;
			el.dispatchEvent( new Event( 'change', { bubbles: true } ) );

		}

		return true;

	}

	return false;

}

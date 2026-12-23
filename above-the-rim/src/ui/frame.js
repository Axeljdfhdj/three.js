import { h } from './dom.js';

/** Standard frame: back button, heading and a scrolling body. */
export function frame( screens, title, body, { note, side = 'left', foot, back = true } = {} ) {

	return h( `div.panel.${ side }`, null,
		h( 'header', null, back ? h( 'button.back', { 'aria-label': 'Back', onclick: () => screens.back() }, '‹' ) : null, h( 'h1', null, title ) ),
		note ? h( 'p.lede', null, note ) : null,
		h( 'div.body', null, body ),
		foot ? h( 'footer', null, foot ) : null );

}

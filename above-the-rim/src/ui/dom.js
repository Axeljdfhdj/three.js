/**
 * Small element builder. Text children are always inserted as text, so names the
 * player types in are safe to show anywhere.
 *
 * @param {string} spec - Tag with optional classes, for example `button.big`.
 * @param {Object} [props] - Attributes, `on*` handlers, `style` object or `data` object.
 * @param {...*} children
 * @return {HTMLElement}
 */
export function h( spec, props, ...children ) {

	const [ tag, ...classes ] = spec.split( '.' );
	const e = document.createElement( tag || 'div' );
	if ( classes.length ) e.className = classes.join( ' ' );
	if ( tag === 'button' ) e.type = 'button';

	for ( const k in props || {} ) {

		const v = props[ k ];
		if ( v === undefined || v === null || v === false ) continue;
		if ( k.startsWith( 'on' ) ) e.addEventListener( k.slice( 2 ).toLowerCase(), v );
		else if ( k === 'style' ) for ( const s in v ) e.style.setProperty( s, v[ s ] );
		else if ( k === 'data' ) Object.assign( e.dataset, v );
		else if ( k === 'value' ) e.value = v;
		else if ( k === 'checked' ) e.checked = true;
		else e.setAttribute( k, v === true ? '' : v );

	}

	add( e, children );
	return e;

}

function add( e, children ) {

	for ( const c of children ) {

		if ( c === null || c === undefined || c === false ) continue;
		if ( Array.isArray( c ) ) add( e, c );
		else e.append( c instanceof Node ? c : String( c ) );

	}

}

export function svg( tag, attrs, ...children ) {

	const e = document.createElementNS( 'http://www.w3.org/2000/svg', tag );
	for ( const k in attrs ) e.setAttribute( k, attrs[ k ] );
	e.append( ...children );
	return e;

}

let uid = 0;

/** Row of mutually exclusive buttons. `options` is [ value, label ][]. */
export function segmented( label, options, value, change ) {

	const group = h( 'div.segmented', { role: 'radiogroup', 'aria-label': label } );

	const paint = v => {

		for ( const b of group.children ) {

			const on = b.dataset.value === String( v );
			b.setAttribute( 'aria-checked', on );
			b.classList.toggle( 'on', on );

		}

	};

	for ( const [ v, text ] of options ) group.append( h( 'button', { role: 'radio', data: { value: v }, onclick: () => {

		paint( v );
		change( v );

	} }, text ) );

	paint( value );
	return field( label, group );

}

/** Previous and next buttons around a value. `render( value )` returns a node or text. */
export function stepper( label, values, value, render, change ) {

	let i = Math.max( 0, values.indexOf( value ) );
	const shown = h( 'div.value', { 'aria-live': 'polite' } );

	const go = d => {

		i = ( i + d + values.length ) % values.length;
		shown.replaceChildren( render( values[ i ] ) );
		if ( d ) change( values[ i ] );

	};

	const e = field( label, h( 'div.stepper', null,
		h( 'button', { 'aria-label': `Previous ${ label.toLowerCase() }`, onclick: () => go( - 1 ) }, '‹' ), shown,
		h( 'button', { 'aria-label': `Next ${ label.toLowerCase() }`, onclick: () => go( 1 ) }, '›' ) ) );
	go( 0 );
	return e;

}

export function slider( label, { min, max, step, value, format = v => v }, change ) {

	const id = `f${ ++ uid }`, out = h( 'output', { for: id }, format( value ) );
	const input = h( 'input', { id, type: 'range', min, max, step, value } );
	input.value = value;
	input.addEventListener( 'input', () => {

		out.textContent = format( Number( input.value ) );
		change( Number( input.value ) );

	} );
	const e = h( 'div.field', null, h( 'label', { for: id }, label ), h( 'div.slider', null, input, out ) );
	e.input = input;
	return e;

}

export function toggle( label, value, change, note ) {

	const b = h( 'button.toggle', { role: 'switch', 'aria-checked': String( !! value ), 'aria-label': label, onclick: () => {

		const on = b.getAttribute( 'aria-checked' ) !== 'true';
		b.setAttribute( 'aria-checked', String( on ) );
		change( on );

	} }, h( 'i' ) );
	return field( label, b, note );

}

/** Colour choices as swatches, plus an optional free picker. */
export function swatches( label, colors, value, change, free = false ) {

	const row = h( 'div.swatches', { role: 'radiogroup', 'aria-label': label } );

	const paint = v => {

		for ( const b of row.querySelectorAll( 'button' ) ) b.setAttribute( 'aria-checked', String( b.dataset.color.toLowerCase() === v.toLowerCase() ) );

	};

	colors.forEach( ( c, i ) => row.append( h( 'button', { role: 'radio', 'aria-label': `${ label } ${ i + 1 }`, data: { color: c }, style: { '--c': c }, onclick: () => {

		paint( c );
		change( c );

	} } ) ) );

	if ( free ) {

		const pick = h( 'input', { type: 'color', value, 'aria-label': `${ label }, any color` } );
		pick.addEventListener( 'input', () => {

			paint( pick.value );
			change( pick.value );

		} );
		row.append( pick );

	}

	paint( value );
	return field( label, row );

}

export function field( label, control, note ) {

	return h( 'div.field', null, h( 'span.label', null, label ), control, note ? h( 'p.note', null, note ) : null );

}

export function table( head, rows, { className = '', highlight = - 1 } = {} ) {

	return h( 'div.scroll', null, h( `table${ className ? '.' + className : '' }`, null,
		h( 'thead', null, h( 'tr', null, head.map( ( t, i ) => h( i ? 'th.n' : 'th', { scope: 'col' }, t ) ) ) ),
		h( 'tbody', null, rows.map( ( r, k ) => h( k === highlight ? 'tr.me' : 'tr', null, r.map( ( c, i ) => h( i ? 'td.n' : 'td', null, c ) ) ) ) ) ) );

}

/** Writes text only when it changed. */
export function set( e, text ) {

	if ( e.textValue !== text ) {

		e.textValue = text;
		e.textContent = text;

	}

}

export function show( e, on ) {

	if ( e.hidden === on ) e.hidden = ! on;

}

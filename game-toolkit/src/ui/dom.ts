type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown> & { class?: string; style?: Partial<CSSStyleDeclaration> | string; dataset?: Record<string, string> };

/**
 * Tiny hyperscript helper: `h( 'button', { class: 'gtk-btn', onclick: fn }, 'Play' )`.
 * Keys starting with `on` become listeners; `class`, `style`, `dataset` are handled; other
 * keys are set as properties (falling back to attributes).
 */
export function h<K extends keyof HTMLElementTagNameMap>( tag: K, props: Props | null = null, ...children: ( Child | Child[] )[] ): HTMLElementTagNameMap[ K ] {

	const el = document.createElement( tag );
	if ( props ) {

		for ( const [ key, value ] of Object.entries( props ) ) {

			if ( value === undefined || value === null || value === false ) continue;
			if ( key === 'class' ) el.className = String( value );
			else if ( key === 'style' ) {

				if ( typeof value === 'string' ) el.style.cssText = value;
				else Object.assign( el.style, value );

			} else if ( key === 'dataset' ) Object.assign( el.dataset, value );
			else if ( key.startsWith( 'on' ) && typeof value === 'function' ) el.addEventListener( key.slice( 2 ).toLowerCase(), value as EventListener );
			else if ( key in el ) ( el as unknown as Record<string, unknown> )[ key ] = value;
			else el.setAttribute( key, value === true ? '' : String( value ) );

		}

	}

	for ( const c of children.flat() ) {

		if ( c === null || c === undefined || c === false ) continue;
		el.append( c instanceof Node ? c : document.createTextNode( String( c ) ) );

	}

	return el;

}

/** Escape text for innerHTML use. */
export function escapeHTML( s: string ): string {

	return s.replace( /[&<>"']/g, ( c ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ c ]! ) );

}

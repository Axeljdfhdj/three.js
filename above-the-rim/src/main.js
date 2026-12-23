import { App } from './app/App.js';

function supported() {

	try {

		return !! document.createElement( 'canvas' ).getContext( 'webgl2' );

	} catch {

		return false;

	}

}

function fail( text ) {

	const p = document.createElement( 'p' );
	p.className = 'fatal';
	p.textContent = text;
	document.body.append( p );

}

if ( ! supported() ) fail( 'Above the Rim needs WebGL 2. Turn on hardware acceleration in your browser settings, or try another browser.' );
else {

	const app = window.game = new App();
	app.start().catch( e => {

		console.error( e );
		fail( 'The game could not start. Reload the page to try again.' );

	} );

}

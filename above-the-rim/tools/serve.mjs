// Small static server for development. Usage: node tools/serve.mjs [port]
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

/* global console */

const game = resolve( fileURLToPath( new URL( '..', import.meta.url ) ) );
const root = resolve( game, '..' );
const TYPES = {
	'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
	'.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8'
};

/** Serves the repository so the game can import three.js from build/. */
export function serve( port = 8080, base = root ) {

	const server = createServer( ( request, response ) => {

		const path = decodeURIComponent( new URL( request.url, 'http://localhost' ).pathname );

		if ( path === '/' && base === root ) {

			response.writeHead( 302, { Location: '/above-the-rim/' } );
			response.end();
			return;

		}

		let file = normalize( join( base, path ) );

		if ( file !== base && ! file.startsWith( base + sep ) ) {

			response.writeHead( 403 );
			response.end();
			return;

		}

		try {

			if ( statSync( file ).isDirectory() ) file = join( file, 'index.html' );
			const size = statSync( file ).size;
			response.writeHead( 200, { 'Content-Type': TYPES[ extname( file ) ] || 'application/octet-stream', 'Content-Length': size, 'Cache-Control': 'no-cache' } );
			createReadStream( file ).pipe( response );

		} catch {

			response.writeHead( 404 );
			response.end( 'Not found' );

		}

	} );

	return new Promise( ( done, fail ) => {

		server.on( 'error', fail );
		server.listen( port, '127.0.0.1', () => done( server ) );

	} );

}

if ( process.argv[ 1 ] && resolve( process.argv[ 1 ] ) === fileURLToPath( import.meta.url ) ) {

	const port = Number( process.argv[ 2 ] || process.env.PORT || 8080 );
	await serve( port );
	console.log( `Above the Rim is running at http://localhost:${ port }/above-the-rim/` );

}

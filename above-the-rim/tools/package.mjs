// Builds a standalone copy of the game in dist/ that any static host can serve.
// Usage: node tools/package.mjs
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

/* global console */

const game = fileURLToPath( new URL( '..', import.meta.url ) ), out = join( game, 'dist' ), build = join( game, '../build' );

for ( const f of [ 'three.module.js', 'three.core.js' ] ) {

	if ( ! existsSync( join( build, f ) ) ) {

		console.error( `Missing build/${ f }. Run "npm run build" in the repository root first.` );
		process.exit( 1 );

	}

}

rmSync( out, { recursive: true, force: true } );
mkdirSync( join( out, 'lib' ), { recursive: true } );
for ( const dir of [ 'src', 'css', 'assets' ] ) cpSync( join( game, dir ), join( out, dir ), { recursive: true } );
for ( const f of [ 'three.module.js', 'three.core.js' ] ) cpSync( join( build, f ), join( out, 'lib', f ) );

const page = readFileSync( join( game, 'index.html' ), 'utf8' ), linked = page.replace( '../build/three.module.js', './lib/three.module.js' );
if ( linked === page ) throw new Error( 'index.html no longer points at ../build/three.module.js' );
writeFileSync( join( out, 'index.html' ), linked );

let files = 0, bytes = 0;

function measure( dir ) {

	for ( const f of readdirSync( dir, { withFileTypes: true } ) ) {

		const path = join( dir, f.name );
		if ( f.isDirectory() ) measure( path );
		else {

			files ++;
			bytes += statSync( path ).size;

		}

	}

}

measure( out );
console.log( `dist/ is ready: ${ files } files, ${ ( bytes / 1048576 ).toFixed( 1 ) } MB` );

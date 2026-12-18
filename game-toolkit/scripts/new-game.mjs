#!/usr/bin/env node
/**
 * Create a new game from games/_template.
 *
 *   npm run new-game -- my-game "My Game"
 *   npm run game -- dev my-game     (= node scripts/game.mjs dev my-game)
 */
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const [ name, title = name ] = process.argv.slice( 2 );

if ( ! name || ! /^[a-z0-9][a-z0-9-_]*$/i.test( name ) ) {

	console.error( 'Usage: npm run new-game -- <name> ["Title"]   (name: letters, digits, - and _)' );
	process.exit( 1 );

}

const target = path.join( root, 'games', name );
if ( existsSync( target ) ) {

	console.error( `games/${name} already exists` );
	process.exit( 1 );

}

cpSync( path.join( root, 'games/_template' ), target, { recursive: true } );
for ( const file of [ 'index.html', 'main.ts' ] ) {

	const p = path.join( target, file );
	writeFileSync( p, readFileSync( p, 'utf8' ).replaceAll( '__TITLE__', title.replace( /[<>&'"]/g, '' ) ) );

}

console.log( `Created games/${name}\n  dev:     node scripts/game.mjs dev ${name}\n  build:   node scripts/game.mjs build ${name}   → dist/${name}` );

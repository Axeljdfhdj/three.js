#!/usr/bin/env node
/**
 * Run / build / preview a game from `games/<name>`.
 *
 *   node scripts/game.mjs dev demo        # dev server with HMR
 *   node scripts/game.mjs build demo      # standalone static build in dist/demo
 *   node scripts/game.mjs preview demo    # serve dist/demo
 *
 * A game may provide its own `games/<name>/vite.config.ts` exporting a config created with
 * `createGameConfig()`; otherwise the shared base config is used.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, build, preview, mergeConfig } from 'vite';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const [ command = 'dev', name = 'demo', ...rest ] = process.argv.slice( 2 );
const gameDir = path.join( root, 'games', name );

if ( ! existsSync( path.join( gameDir, 'index.html' ) ) ) {

	console.error( `Game "${name}" not found (expected ${gameDir}/index.html)` );
	process.exit( 1 );

}

const portArg = rest.find( ( a ) => a.startsWith( '--port=' ) );
const port = portArg ? Number( portArg.split( '=' )[ 1 ] ) : undefined;

const { createGameConfig } = await import( path.join( root, 'vite.config.base.ts' ) ).catch( async () => {

	// Node cannot import .ts directly without a loader; fall back to tsx's ESM loader.
	const { tsImport } = await import( 'tsx/esm/api' );
	return tsImport( path.join( root, 'vite.config.base.ts' ), import.meta.url );

} );

let config = createGameConfig( gameDir );
const custom = path.join( gameDir, 'vite.config.ts' );
if ( existsSync( custom ) ) {

	const { tsImport } = await import( 'tsx/esm/api' );
	const mod = await tsImport( custom, import.meta.url );
	config = mergeConfig( config, mod.default ?? {} );

}

config = { ...config, configFile: false };
if ( port ) config = mergeConfig( config, { server: { port, strictPort: true }, preview: { port, strictPort: true } } );

if ( command === 'dev' ) {

	const server = await createServer( config );
	await server.listen();
	server.printUrls();

} else if ( command === 'build' ) {

	await build( config );

} else if ( command === 'preview' ) {

	const server = await preview( config );
	server.printUrls();

} else {

	console.error( `Unknown command "${command}". Use dev | build | preview.` );
	process.exit( 1 );

}

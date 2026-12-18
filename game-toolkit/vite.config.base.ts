import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { defineConfig, mergeConfig, type UserConfig } from 'vite';

const toolkitRoot = path.dirname( fileURLToPath( import.meta.url ) );

/**
 * Shared Vite configuration for every game in `games/`.
 *
 * - `@gtk/<module>` resolves to `src/<module>/index.ts`, so a game imports only the
 *   modules it needs (and Rollup/Rolldown only bundles those).
 * - Heavy, optional dependencies (Rapier, Recast, Colyseus, Howler, Yuka) are split into
 *   their own chunks so that modules loaded with dynamic `import()` stay out of the main bundle.
 */
export function createGameConfig( gameDir: string, overrides: UserConfig = {} ): UserConfig {

	const base = defineConfig( {
		root: gameDir,
		base: './',
		publicDir: path.join( gameDir, 'public' ),
		resolve: {
			alias: [
				{ find: /^@gtk\/(.+)$/, replacement: path.join( toolkitRoot, 'src/$1/index.ts' ) }
			],
			dedupe: [ 'three' ]
		},
		server: {
			host: true,
			fs: { allow: [ toolkitRoot ] }
		},
		build: {
			outDir: path.join( toolkitRoot, 'dist', path.basename( gameDir ) ),
			emptyOutDir: true,
			target: 'es2022',
			sourcemap: true,
			chunkSizeWarningLimit: 2500,
			rollupOptions: {
				output: {
					manualChunks( id: string ) {

						if ( ! id.includes( 'node_modules' ) ) return undefined;
						if ( id.includes( '@dimforge' ) ) return 'vendor-rapier';
						if ( id.includes( 'recast-navigation' ) ) return 'vendor-recast';
						if ( id.includes( 'colyseus' ) || id.includes( 'msgpackr' ) ) return 'vendor-colyseus';
						if ( id.includes( 'howler' ) ) return 'vendor-howler';
						if ( id.includes( 'yuka' ) ) return 'vendor-yuka';
						if ( id.includes( 'gsap' ) ) return 'vendor-gsap';
						if ( id.includes( 'three' ) ) return 'vendor-three';
						return undefined;

					}
				}
			}
		},
		optimizeDeps: {
			// The -compat builds inline their wasm as base64; excluding avoids pre-bundling churn.
			exclude: [ '@dimforge/rapier3d-compat', '@recast-navigation/wasm' ]
		}
	} );

	return mergeConfig( base, overrides );

}

export { toolkitRoot };

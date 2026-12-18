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
		// 3D formats Vite does not know by default: allows `import url from './model.glb'` (and `?inline`).
		assetsInclude: [ '**/*.glb', '**/*.gltf', '**/*.hdr', '**/*.ktx2' ],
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
			// rapier3d-compat inlines its wasm as base64 (~4.3 MB, ~1.7 MB gzipped), loaded on demand.
			chunkSizeWarningLimit: 4500,
			rolldownOptions: {
				output: {
					// One chunk per heavy library. Rapier, Recast and Colyseus are only reached through
					// dynamic import() in the toolkit, so they download when a game first needs them.
					// three's addons are not grouped: lazily imported loaders stay on-demand chunks.
					codeSplitting: {
						groups: [
							// Keep Vite's preload helper out of vendor chunks, otherwise the entry would
							// statically import (and preload) whichever lazy library it landed in.
							{ name: 'runtime', test: /preload-helper/, priority: 30 },
							{ name: 'vendor-rapier', test: /node_modules[\\/]@dimforge[\\/]/, priority: 10 },
							{ name: 'vendor-recast', test: /node_modules[\\/](@recast-navigation|recast-navigation)[\\/]/, priority: 10 },
							{ name: 'vendor-colyseus', test: /node_modules[\\/](@colyseus|msgpackr|ws)[\\/]/, priority: 10 },
							{ name: 'vendor-howler', test: /node_modules[\\/]howler[\\/]/, priority: 10 },
							{ name: 'vendor-yuka', test: /node_modules[\\/]yuka[\\/]/, priority: 10 },
							{ name: 'vendor-gsap', test: /node_modules[\\/]gsap[\\/]/, priority: 10 },
							{ name: 'vendor-three', test: /node_modules[\\/]three[\\/]build[\\/]/, priority: 20 }
						]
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

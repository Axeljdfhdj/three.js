import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath( new URL( './src/', import.meta.url ) );

export default defineConfig( {
	resolve: {
		alias: [ { find: /^@gtk\/(.+)$/, replacement: `${src}$1/index.ts` } ]
	},
	test: {
		include: [ 'tests/unit/**/*.test.ts', 'games/*/tests/**/*.test.ts' ],
		environment: 'node',
		testTimeout: 20000,
		hookTimeout: 20000
	}
} );

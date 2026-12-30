import { join } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		exclude: [...configDefaults.exclude, '**/scratch/**'],
		setupFiles: [join(import.meta.dirname, 'test-day.setup.ts')],
		testTimeout: 60_000,
		hookTimeout: 60_000
	}
});

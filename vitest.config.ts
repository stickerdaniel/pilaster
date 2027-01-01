import { join } from 'node:path';
import { configDefaults, defineConfig, type Plugin } from 'vitest/config';
import manifest from './release/package.json' with { type: 'json' };

const { exports, name } = manifest;
const inside = (...path: readonly string[]) => join(import.meta.dirname, ...path);
const sources = new Map(
	Object.entries(exports).flatMap(([path, file]) =>
		typeof file === 'string'
			? [[path.replace('.', name), inside(file.replace('dist', 'packages').replace(/js$/, 'ts'))]]
			: []
	)
);

const examples: Plugin = {
	name: 'examples',
	enforce: 'pre',
	resolveId(source, importer) {
		if (!importer?.startsWith(inside('examples')) || /^[./]/.test(source)) return null;
		return sources.get(source) ?? this.resolve(source, sources.get(`${name}/domain`));
	}
};

export default defineConfig({
	plugins: [examples],
	test: {
		exclude: [...configDefaults.exclude, '**/scratch/**'],
		setupFiles: [
			inside('test-day.setup.ts'),
			inside('test-language.setup.ts'),
			inside('packages/source-domain/src/testing/runs.setup.ts')
		],
		testTimeout: 60_000,
		hookTimeout: 60_000
	}
});

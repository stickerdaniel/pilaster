import { join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { SOURCES } from '../../release/sources.ts';

const examples = join(import.meta.dirname, '../../examples/');

const packagesOfExample: Plugin = {
	name: 'packages-of-example',
	enforce: 'pre',
	resolveId(source, importer) {
		if (!importer || !importer.startsWith(examples) || /^[./]/.test(source)) return null;
		return this.resolve(source, import.meta.filename, { skipSelf: true });
	}
};

export default defineConfig({
	base: '/demo/',
	plugins: [packagesOfExample, tailwindcss()],
	resolve: {
		alias: [...SOURCES].map(([name, file]) => ({
			find: new RegExp(`^${name}$`),
			replacement: file
		}))
	},
	worker: { format: 'es', plugins: () => [packagesOfExample] },
	server: { host: '127.0.0.1' }
});

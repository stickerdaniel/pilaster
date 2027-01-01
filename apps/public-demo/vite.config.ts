import { join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { PACKAGE, SOURCES } from '../../release/sources.ts';
import { fewFiles } from './files.ts';
import { frame } from './page.ts';

const examples = join(import.meta.dirname, '../../examples/');

const STYLES = `${PACKAGE}/ui/theme.css`;
const uiOfVisitor = join(import.meta.dirname, 'src/ui.ts');

const packagesOfExample: Plugin = {
	name: 'packages-of-example',
	enforce: 'pre',
	resolveId(source, importer) {
		if (!importer || !importer.startsWith(examples) || /^[./]/.test(source)) return null;
		if (source === `${PACKAGE}/ui`) return uiOfVisitor;
		return SOURCES.get(source) ?? this.resolve(source, import.meta.filename, { skipSelf: true });
	}
};

export default defineConfig({
	base: '/demo/',
	plugins: [packagesOfExample, frame(), fewFiles(), tailwindcss()],
	resolve: {
		alias: { [STYLES]: SOURCES.get(STYLES) ?? '' }
	},
	worker: { format: 'es', plugins: () => [packagesOfExample] },
	server: { host: '127.0.0.1' }
});

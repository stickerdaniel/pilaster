import { join } from 'node:path';
import { build } from 'vite';

const ROOT = join(import.meta.dirname, '..');

export default async () => {
	await build({
		root: ROOT,
		logLevel: 'warn',
		build: {
			rolldownOptions: {
				input: ['index.html', 'e2e/gallery.html', 'e2e/board.html'].map((page) => join(ROOT, page))
			}
		}
	});
};

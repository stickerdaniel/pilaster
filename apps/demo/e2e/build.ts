import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'vite';
import { DIST } from '../src/testing/dist.ts';

const ROOT = join(import.meta.dirname, '..');

export default async () => {
	await build({
		root: ROOT,
		logLevel: 'warn',
		build: {
			outDir: DIST,
			rolldownOptions: {
				input: ['index.html', 'e2e/gallery.html', 'e2e/board.html'].map((page) => join(ROOT, page))
			}
		}
	});
	return () => rm(DIST, { recursive: true });
};

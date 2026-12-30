import { globSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'vite';
import { DIST } from '../src/testing/dist.ts';

const ROOT = join(import.meta.dirname, '..');

export const buildPages = (pages: readonly string[], options: { readonly emptyOutDir: boolean }) =>
	build({
		root: ROOT,
		logLevel: 'warn',
		build: {
			outDir: DIST,
			...options,
			rolldownOptions: { input: pages.map((page) => join(ROOT, page)) }
		}
	});

export default async () => {
	await buildPages(['index.html'], { emptyOutDir: true });
	await buildPages(globSync('e2e/*.html', { cwd: ROOT }), { emptyOutDir: false });
	return () => rm(DIST, { recursive: true });
};

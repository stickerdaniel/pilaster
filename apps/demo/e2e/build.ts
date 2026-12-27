import { globSync } from 'node:fs';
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
				input: ['index.html', ...globSync('e2e/*.html', { cwd: ROOT })].map((page) =>
					join(ROOT, page)
				)
			}
		}
	});
	return () => rm(DIST, { recursive: true });
};

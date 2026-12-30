import { rm } from 'node:fs/promises';
import { buildPages } from '../e2e/build.ts';
import { DIST } from '../src/testing/dist.ts';

export default async () => {
	await buildPages(['index.html'], { emptyOutDir: true });
	return () => rm(DIST, { recursive: true });
};

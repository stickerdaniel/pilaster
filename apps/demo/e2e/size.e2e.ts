import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { open, test } from './demo.ts';

const MOST = 443;

test(`the first list needs at most ${MOST} kB of code and styles`, async ({ page, few }) => {
	const loaded = new Set<string>();
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (/\.(js|css)$/.test(pathname)) loaded.add(pathname);
	});
	await open(page, few);
	await expect(page.getByRole('row')).toHaveCount(4);
	let before = 0;
	const grew = () => {
		const more = loaded.size > before;
		before = loaded.size;
		return more;
	};
	await expect.poll(grew, { intervals: [1000] }).toBe(false);

	const sizes = await Promise.all(
		[...loaded].map(async (file) => {
			const kB = gzipSync(await readFile(join(DIST, file))).length / 1000;
			return { file, kB: Math.round(kB * 10) / 10 };
		})
	);
	const largest = sizes.toSorted((a, b) => b.kB - a.kB).map(({ file, kB }) => `${kB} kB ${file}`);
	const total = sizes.reduce((sum, { kB }) => sum + kB, 0);
	const measured = [`${total.toFixed(1)} of ${MOST} kB`, ...largest].join('\n');
	console.log(measured);
	expect(total, measured).toBeLessThanOrEqual(MOST);
});

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { open, test, three } from './demo.ts';

const MOST = { list: 401, record: 436 };

const kBOf = async (file: string) => gzipSync(await readFile(join(DIST, file))).length / 1000;

test(`the first list needs at most ${MOST.list} kB of code and styles, and its first record ${MOST.record} kB`, async ({
	page,
	few
}) => {
	const loaded = new Set<string>();
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (/\.(js|css)$/.test(pathname)) loaded.add(pathname);
	});
	const weigh = async (most: number) => {
		let before = 0;
		const grew = () => {
			const more = loaded.size > before;
			before = loaded.size;
			return more;
		};
		await expect.poll(grew, { intervals: [1000] }).toBe(false);
		const sizes = await Promise.all(
			[...loaded].map(async (file) => ({ file, kB: await kBOf(file) }))
		);
		const largest = sizes.toSorted((a, b) => b.kB - a.kB);
		const total = sizes.reduce((sum, { kB }) => sum + kB, 0);
		const measured = [
			`${total.toFixed(1)} of ${most} kB`,
			...largest.map(({ file, kB }) => `${kB.toFixed(1)} kB ${file}`)
		].join('\n');
		console.log(measured);
		expect(total, measured).toBeLessThanOrEqual(most);
	};

	const { answer } = await open(page, few, { held: true });
	await expect(page.getByRole('heading', { level: 1, name: 'Bookings' })).toBeVisible();
	await weigh(MOST.list);
	answer();
	await expect(page.getByRole('row')).toHaveCount(4);
	const [{ code }] = three.bookings as [(typeof three.bookings)[number]];
	await page.getByRole('link', { name: code }).click();
	await expect(page.getByRole('heading', { level: 1, name: code })).toBeVisible();
	await weigh(MOST.record);
});

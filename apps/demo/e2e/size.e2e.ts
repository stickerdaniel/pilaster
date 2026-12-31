import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { open, test, three, type Demo } from './demo.ts';
import { whatGrew } from './grown.ts';

const MOST = { list: 435, record: 482 };

const kBOf = async (file: string) => gzipSync(await readFile(join(DIST, file))).length / 1000;

const walk = async (
	page: Page,
	demo: Demo,
	reached: (step: keyof typeof MOST, loaded: readonly string[]) => Promise<void> | void
) => {
	const loaded = new Set<string>();
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (/\.(js|css)$/.test(pathname)) loaded.add(pathname);
	});
	const settled = async () => {
		let before = 0;
		const grew = () => {
			const more = loaded.size > before;
			before = loaded.size;
			return more;
		};
		await expect.poll(grew, { intervals: [1000] }).toBe(false);
		return [...loaded];
	};

	const { answer } = await open(page, demo, { held: true });
	await expect(page.getByRole('heading', { level: 1, name: 'Bookings' })).toBeVisible();
	await reached('list', await settled());
	answer();
	await expect(page.getByRole('row')).toHaveCount(4);
	const [{ code }] = three.bookings as [(typeof three.bookings)[number]];
	await page.getByRole('link', { name: code }).click();
	await expect(page.getByRole('heading', { level: 1, name: code })).toBeVisible();
	await reached('record', await settled());
};

test(`the first list needs at most ${MOST.list} kB of code and styles, and its first record ${MOST.record} kB`, async ({
	browser,
	page,
	few
}) => {
	test.slow();
	const loadedFrom = async (dist: string, step: keyof typeof MOST) => {
		const context = await browser.newContext();
		const before = await context.newPage();
		await before.route(`${few.url}/**`, (route) => {
			const { pathname } = new URL(route.request().url());
			if (pathname.startsWith('/api/')) return route.continue();
			return route.fulfill({
				path: join(dist, pathname.startsWith('/assets/') ? pathname : 'index.html')
			});
		});
		const files = { list: [] as readonly string[], record: [] as readonly string[] };
		try {
			await walk(before, few, (at, loaded) => {
				files[at] = loaded;
			});
			return files[step];
		} finally {
			await before.unrouteAll({ behavior: 'ignoreErrors' });
			await context.close();
		}
	};
	await walk(page, few, async (step, loaded) => {
		const sizes = await Promise.all(loaded.map(async (file) => ({ file, kB: await kBOf(file) })));
		const largest = sizes.toSorted((a, b) => b.kB - a.kB);
		const total = sizes.reduce((sum, { kB }) => sum + kB, 0);
		const measured = [
			`${total.toFixed(1)} of ${MOST[step]} kB`,
			...largest.map(({ file, kB }) => `${kB.toFixed(1)} kB ${file}`)
		];
		if (total > MOST[step] || process.env['GROWN'])
			measured.push(await whatGrew(loaded, (dist) => loadedFrom(dist, step)));
		console.log(measured.join('\n'));
		expect(total, measured.join('\n')).toBeLessThanOrEqual(MOST[step]);
	});
});

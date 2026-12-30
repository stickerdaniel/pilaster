import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { expect, type Page } from '@playwright/test';
import { holdBack, open, set, test, type Demo } from './demo.ts';

const [first] = set.parts as [(typeof set.parts)[number]];
const COUNT = 16;
const shop = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [],
	parts: Array.from({ length: COUNT }, (_, index) => ({
		...first,
		id: `p${10 + index}`,
		name: `Part ${index}`,
		price: 5 + index,
		sizes: [],
		internal: false
	}))
};
const TITLE = 'Write parts report';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Your actions' });
const bar = (page: Page) => page.getByRole('progressbar', { name: TITLE });
const steps = (page: Page) =>
	page.evaluate(() => Reflect.get(window, 'steps') as ReadonlyArray<readonly [string, number]>);

const watchBar = (page: Page) =>
	page.addInitScript(() => {
		const steps: Array<readonly [string, number]> = [];
		Object.assign(window, { steps });
		const look = () => {
			const bar = document.querySelector('[role=progressbar]');
			const filled = bar?.firstElementChild?.firstElementChild;
			const text = bar?.getAttribute('aria-valuetext');
			if (bar && filled && text && steps.at(-1)?.[0] !== text)
				steps.push([text, filled.getBoundingClientRect().width / bar.clientWidth]);
			requestAnimationFrame(look);
		};
		look();
	});

for (const width of [1440, 390])
	test(`the report of the parts runs with a bar that moves and ends with its file at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await watchBar(page);
		await open(page, await start(shop), { path: '/parts' });
		await button(page, 'Actions').click();
		await page.getByRole('menuitem', { name: TITLE }).click();
		await button(page, 'Write report').press('Enter');
		await expect(panel(page)).toBeVisible();
		await expect(bar(page)).toBeVisible();
		const file = button(page, 'Download parts.csv');
		await expect(file).toBeVisible({ timeout: 40_000 });
		await expect(bar(page)).toHaveCount(0);
		const moved = (await steps(page)).filter(([text]) => text.includes(' of '));
		expect(moved.length).toBeGreaterThan(2);
		expect(moved.map(([, share]) => share)).toEqual(
			moved.map(([, share]) => share).toSorted((one, other) => one - other)
		);
		expect(moved.at(-1)?.[1]).toBeGreaterThan(0.5);

		const box = await file.boundingBox();
		expect(box?.height).toBeGreaterThanOrEqual(width === 390 ? 40 : 28);
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
		for (let times = 0; times < 2; times += 1) {
			const [download] = await Promise.all([page.waitForEvent('download'), file.click()]);
			expect(download.suggestedFilename()).toBe('parts.csv');
			const text = await readFile(await download.path(), 'utf8');
			expect(text.trimEnd().split('\r\n')).toEqual([
				'"Name","Made in","Price in €","Pieces per pack"',
				...shop.parts.map(({ name, madeIn, price }) => `"${name}","${madeIn ?? ''}","${price}",""`)
			]);
		}
		await expect(panel(page).getByRole('alert')).toHaveCount(0);
	});

const writeReport = async (page: Page, demo: Pick<Demo, 'url'>) => {
	await open(page, demo, { path: '/parts' });
	await button(page, 'Actions').click();
	await page.getByRole('menuitem', { name: TITLE }).click();
	await button(page, 'Write report').press('Enter');
};
const namesOfSaved = (page: Page) => {
	const names: string[] = [];
	page.on('download', (download) => names.push(download.suggestedFilename()));
	return names;
};

test('a download goes on when the person closes the panel before the address is there', async ({
	page,
	start
}) => {
	const names = namesOfSaved(page);
	await writeReport(page, await start(shop));
	const file = button(page, 'Download parts.csv');
	await expect(file).toBeVisible({ timeout: 40_000 });
	const { held, release } = await holdBack(page, 'PilasterResult');
	await file.click();
	await expect(button(page, 'Opening parts.csv')).toBeDisabled();
	await expect.poll(() => held.length).toBe(1);
	await panel(page).getByRole('button', { name: 'Close' }).click();
	await expect(panel(page)).toHaveCount(0);
	release();
	await expect.poll(() => names).toEqual(['parts.csv']);
});

test('a second press on a file that a slow storage holds back saves it once', async ({
	page,
	start
}) => {
	const demo = await start(shop);
	const waiting: ServerResponse[] = [];
	demo.serve('/api/slow', (_, outgoing) => void waiting.push(outgoing));
	const names = namesOfSaved(page);
	await writeReport(page, demo);
	const file = button(page, 'Download parts.csv');
	await expect(file).toBeVisible({ timeout: 40_000 });
	await page.route('**/api/', async (route) => {
		if (!route.request().postData()?.includes('"tag":"PilasterResult"')) return route.fallback();
		const response = await route.fetch();
		const body = (await response.text()).replace(/"address":"[^"]+"/, '"address":"/api/slow"');
		return route.fulfill({ response, body });
	});
	for (const presses of [1, 2]) {
		await file.click();
		await expect.poll(() => waiting.length).toBe(presses);
	}
	for (const outgoing of waiting)
		outgoing
			.writeHead(200, {
				'content-type': 'text/csv',
				'content-disposition': 'attachment; filename="parts.csv"'
			})
			.end('"Name"');
	await expect.poll(() => names).toEqual(['parts.csv']);
	await page.waitForTimeout(1000);
	expect(names).toHaveLength(1);
});

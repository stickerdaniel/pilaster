import { expect, type Locator, type Page } from '@playwright/test';
import { firstFocus, open, set, test } from './demo.ts';

const [first] = set.parts as [(typeof set.parts)[number]];
const full = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [],
	parts: Array.from({ length: 60 }, (_, index) => ({
		...first,
		id: `part-${index}`,
		name: `Part ${String(index).padStart(2, '0')}`,
		price: 5,
		internal: true
	}))
};

test.use({ contextOptions: { reducedMotion: 'reduce' } });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const message = (page: Page) => page.locator('[data-slot=toast]');
const boxOf = async (target: Locator) => {
	const box = await target.boundingBox();
	if (!box) throw new Error('nothing is shown there');
	return box;
};
const isApart = async (one: Locator, other: Locator) => {
	const [a, b] = [await boxOf(one), await boxOf(other)];
	return (
		a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
	);
};

for (const [width, height] of [
	[1440, 900],
	[1920, 1080],
	[1440, 800],
	[1280, 720],
	[1024, 768]
] as const)
	test(`a message leaves the pager of a full list free at ${width} x ${height}`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		await open(page, await start(full), { path: '/parts' });
		await button(page, 'Actions for Part 00').click();
		await page.getByRole('menuitem', { name: 'Show to everybody' }).click();
		await expect(message(page)).toHaveText('Part 00 is shown to everybody');
		await expect(message(page)).toBeInViewport({ ratio: 1 });
		for (const name of ['Go to next page', 'Go to last page'])
			expect(await isApart(message(page), button(page, name))).toBe(true);
		await button(page, 'Go to next page').click();
		await expect(page).toHaveURL(/\/parts\?.+/);
	});

for (const [width, height] of [
	[1440, 900],
	[1440, 720],
	[1920, 1080],
	[1280, 800]
] as const)
	test(`a message leaves the buttons of an open form free at ${width} x ${height}`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		await open(page, await start(full), { path: '/parts/new' });
		await firstFocus(page);
		await page.getByRole('checkbox', { name: 'Create another' }).click();
		await page.getByLabel('Name').fill('Washer');
		await button(page, 'Create part').click();
		await expect(message(page)).toHaveText('Washer created');
		await expect(page.getByLabel('Name')).toBeFocused();
		for (const name of ['Cancel', 'Create part'])
			expect(await isApart(message(page), button(page, name))).toBe(true);
	});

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

test('a message leaves the buttons of an open form free', async ({ page, start }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page, await start(full), { path: '/parts/new' });
	await firstFocus(page);
	await page.getByRole('checkbox', { name: 'Create another' }).click();
	await page.getByLabel('Name').fill('Washer');
	await button(page, 'Create part').click();
	await expect(message(page)).toHaveText('Washer created');
	await expect(page.getByLabel('Name')).toBeFocused();
	expect(await isApart(message(page), button(page, 'Create part'))).toBe(true);
});

const few = { ...set, bookings: set.bookings.slice(0, 8) };

const removeWithMessage = async (page: Page) => {
	await button(page, 'Actions for BK-3').click();
	await page.getByRole('menuitem', { name: 'Remove' }).click();
	await button(page, 'Remove booking').click();
	await expect(message(page)).toHaveText('BK-3 removed');
	await page.evaluate(() => window.dispatchEvent(new Event('blur')));
	await expect(page.getByRole('dialog', { name: 'Remove BK-3' })).toHaveCount(0);
};

const pressUnderMessage = async (page: Page, targets: Locator) => {
	const covered = await boxOf(message(page));
	const [left, top] = [covered.x, covered.y];
	const [right, bottom] = [left + covered.width, top + covered.height];
	for (const target of await targets.all()) {
		const { x, y, width, height } = await boxOf(target);
		const [from, to] = [Math.max(left, x), Math.min(right, x + width)];
		const [above, below] = [Math.max(top, y), Math.min(bottom, y + height)];
		if (to - from < 8 || below - above < 8) continue;
		const text = await target.innerText();
		await page.mouse.click((from + to) / 2, (above + below) / 2);
		return text;
	}
	throw new Error('nothing lies in the place of the message');
};

test('a person presses what a menu shows in the place of a message', async ({ page, start }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page, await start(few));
	await removeWithMessage(page);
	await button(page, 'Actions for BK-8').click();
	await pressUnderMessage(page, page.getByRole('menuitem', { name: 'Remove' }));
	await expect(button(page, 'Remove booking')).toBeVisible();
	await expect(message(page)).toBeVisible();
});

test('a person types and picks in a list that opens over a message', async ({ page, start }) => {
	await page.setViewportSize({ width: 800, height: 600 });
	await open(page, await start(few));
	await removeWithMessage(page);
	await button(page, 'New booking').click();
	const room = page.getByRole('combobox', { name: 'Room', exact: true });
	await room.click();
	await expect(page.getByRole('combobox', { name: 'Search room' })).toBeFocused();
	const picked = await pressUnderMessage(page, page.getByRole('option'));
	await expect(room).toHaveText(picked);
});

test('a person presses what a popover shows in the place of a message', async ({ page, start }) => {
	await page.setViewportSize({ width: 800, height: 600 });
	await open(page, await start(few));
	await removeWithMessage(page);
	await button(page, 'Columns').click();
	const columns = page.getByRole('dialog', { name: 'Columns' });
	await expect(columns).toBeInViewport({ ratio: 1 });
	const hidden = columns
		.locator('label')
		.filter({ has: page.getByRole('checkbox', { checked: false }) });
	const picked = await pressUnderMessage(page, hidden);
	await expect(columns.getByRole('checkbox', { name: picked, exact: true })).toBeChecked();
	await expect(message(page)).toBeVisible();
});

for (const [width, height] of [
	[390, 844],
	[844, 390]
] as const)
	test(`a message leaves a question free at ${width} x ${height}`, async ({ page, start }) => {
		await page.setViewportSize({ width, height });
		await open(page, await start(few));
		await removeWithMessage(page);
		await button(page, 'Actions for BK-8').click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		const question = page.getByRole('dialog', { name: 'Remove BK-8' });
		await expect(question).toBeInViewport({ ratio: 1 });
		await expect(message(page)).toBeInViewport({ ratio: 1 });
		expect(await isApart(message(page), question)).toBe(true);
	});

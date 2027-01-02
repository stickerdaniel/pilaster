import { expect, type Locator, type Page } from '@playwright/test';
import { atNow, block, CALENDAR, drawnWeek } from './calendar.ts';
import { open, set, standsStill, test } from './demo.ts';
import { fingerOn } from './finger.ts';
import { KEYBOARD, keyboardCovers, keyboardOpensWithFocus } from './keyboard.ts';

const PHONE = { width: 390, height: 844 };

test.use({ blur: true, viewport: PHONE });

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const drawer = (page: Page) => page.locator('[data-slot=drawer-content]');
const aboveThePage = (page: Page) =>
	page.evaluate(() =>
		document
			.elementsFromPoint(4, 4)
			.map((element) => getComputedStyle(element))
			.filter(({ position }) => position === 'fixed' || position === 'absolute')
			.map(({ backdropFilter, backgroundColor }) => `${backdropFilter} ${backgroundColor}`)
	);

for (const look of ['light', 'dark'] as const)
	test(`the columns blur the page behind their drawer, a single value leaves the rows clear in the ${look} look`, async ({
		page,
		start
	}) => {
		await page.emulateMedia({ colorScheme: look });
		const { settled } = await open(page, await start(few), { path: '/rooms' });
		await settled();
		const isBlurred = async () =>
			(await aboveThePage(page)).includes('blur(4px) oklab(0 0 0 / 0.1)');
		await page.getByRole('button', { name: 'Columns' }).click();
		await expect(drawer(page)).toBeVisible();
		await expect.poll(isBlurred).toBe(true);
		await page.keyboard.press('Escape');
		await expect(drawer(page)).toHaveCount(0);
		await page.getByRole('button', { name: 'Change "Capacity" row by row' }).click();
		await expect(drawer(page)).toBeVisible();
		await standsStill(page);
		expect((await aboveThePage(page)).join()).not.toMatch(/blur|0\.1/);
	});

const edgesOf = (part: Locator) =>
	part.evaluate((element) => {
		const { top, bottom } = element.getBoundingClientRect();
		return { top, bottom };
	});

const typed = {
	'the form': {
		path: '/bookings/new',
		show: (page: Page) => expect(drawer(page)).toBeVisible(),
		field: 'Reason (optional)',
		button: 'Create booking'
	},
	'a single value': {
		path: '/rooms',
		show: (page: Page) =>
			page.getByRole('button', { name: 'Change "Capacity" row by row' }).click(),
		field: 'Capacity',
		button: 'Save and next'
	},
	'a filter': {
		path: '/rooms',
		show: async (page: Page) => {
			await page.getByRole('button', { name: 'Filter', exact: true }).click();
			await page.getByRole('option', { name: 'Coins per hour', exact: true }).click();
		},
		field: 'At most',
		button: /^Show \d+ rooms$/
	},
	'the rooms of the calendar': {
		path: CALENDAR,
		show: (page: Page) => page.getByRole('button', { name: 'Month and rooms' }).click(),
		field: 'Find a room',
		button: 'Close'
	}
};

for (const [name, { path, show, field, button }] of Object.entries(typed))
	test(`the drawer of ${name} stands on the keyboard of a phone, and returns without it`, async ({
		page,
		start
	}) => {
		const { settled } = await open(page, await start(few), { path });
		await settled();
		await show(page);
		const input = drawer(page).getByLabel(field, { exact: true });
		await input.focus();
		await standsStill(page);
		const full = await edgesOf(drawer(page));
		expect(full.bottom).toBe(PHONE.height);
		await keyboardCovers(page, KEYBOARD);
		await expect
			.poll(async () => (await edgesOf(drawer(page))).bottom)
			.toBe(PHONE.height - KEYBOARD);
		expect((await edgesOf(drawer(page))).top).toBeGreaterThanOrEqual(12);
		await expect(input).toBeInViewport({ ratio: 1 });
		for (const part of [input, drawer(page).getByRole('button', { name: button })])
			await expect
				.poll(async () => (await edgesOf(part)).bottom)
				.toBeLessThan(PHONE.height - KEYBOARD);
		await keyboardCovers(page, 0);
		await expect.poll(() => edgesOf(drawer(page))).toEqual(full);
	});

test('a filter that takes the focus by itself stands on the keyboard', async ({ page, start }) => {
	const { settled } = await open(page, await start(few), { path: '/rooms' });
	await settled();
	await page.getByRole('button', { name: 'Filter', exact: true }).click();
	await standsStill(page);
	await keyboardOpensWithFocus(page, KEYBOARD);
	await page.getByRole('option', { name: 'Coins per hour', exact: true }).click();
	await expect(drawer(page).getByLabel('At least', { exact: true })).toBeFocused();
	await expect.poll(async () => (await edgesOf(drawer(page))).bottom).toBe(PHONE.height - KEYBOARD);
});

test('the drawer of the filters grows with the filter it shows', async ({ page, start }) => {
	const { settled } = await open(page, await start(few), { path: '/rooms' });
	await settled();
	await page.getByRole('button', { name: 'Filter', exact: true }).click();
	await expect(drawer(page)).toBeVisible();
	await standsStill(page);
	await page.getByRole('option', { name: 'Coins per hour', exact: true }).click();
	await expect(drawer(page).getByText('Has a value')).toBeInViewport({ ratio: 1 });
});

test.describe('with a finger', () => {
	test.use({ hasTouch: true });

	test('a drawer follows the finger that pulls it', async ({ page, start, browserName }) => {
		test.skip(browserName !== 'chromium', 'The other browsers take no touch from a test');
		await open(page, await start(few), { path: '/rooms' });
		await page.getByRole('button', { name: 'Columns' }).click();
		await expect(drawer(page)).toBeVisible();
		await standsStill(page);
		const top = () => drawer(page).evaluate((element) => element.getBoundingClientRect().top);
		const rest = await top();
		const finger = await fingerOn(page, browserName, PHONE.width / 2, rest + 8);
		for (const way of [20, 60, 100]) await finger.move(rest + 8 + way);
		await expect.poll(top).toBe(rest + 100);
	});
});

const crosses = {
	'a card': (page: Page) => block(page, /^Client visit, .+, Loft/).click(),
	'a new entry': (page: Page) =>
		page.locator('[data-column][data-name="Harbor Room"]').click({ position: { x: 30, y: 800 } }),
	'the small month': (page: Page) => page.getByRole('button', { name: 'Month and rooms' }).click()
};

for (const [name, show] of Object.entries(crosses))
	test(`the cross of ${name} in the calendar stands in the line of its title`, async ({
		page,
		start
	}) => {
		await atNow(page);
		await open(page, await start(drawnWeek), { path: CALENDAR });
		await show(page);
		await expect(drawer(page)).toBeVisible();
		await standsStill(page);
		const middleOf = async (part: Locator) => {
			const box = await part.boundingBox();
			return box ? box.y + box.height / 2 : Number.NaN;
		};
		const cross = await middleOf(drawer(page).getByRole('button', { name: 'Close', exact: true }));
		const title = await middleOf(drawer(page).getByRole('heading').first());
		expect(Math.abs(cross - title)).toBeLessThanOrEqual(4);
	});

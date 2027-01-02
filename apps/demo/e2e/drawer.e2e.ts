import { expect, type Page } from '@playwright/test';
import { open, set, standsStill, test } from './demo.ts';

const PHONE = { width: 390, height: 844 };
const KEYBOARD = 336;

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

test('a drawer stands on the keyboard of a phone and fits above it', async ({ page, start }) => {
	await open(page, await start(few), { path: '/bookings/new' });
	await expect(drawer(page)).toBeVisible();
	const edges = () =>
		drawer(page).evaluate((element) => {
			const { top, bottom } = element.getBoundingClientRect();
			return { bottom, isBelowTheTop: top > 0 };
		});
	await expect.poll(edges).toEqual({ bottom: PHONE.height, isBelowTheTop: true });
	await drawer(page).evaluate(
		({ parentElement }, keyboard) =>
			parentElement?.style.setProperty('--drawer-keyboard-inset', `${keyboard}px`),
		KEYBOARD
	);
	await expect.poll(edges).toEqual({ bottom: PHONE.height - KEYBOARD, isBelowTheTop: true });
});

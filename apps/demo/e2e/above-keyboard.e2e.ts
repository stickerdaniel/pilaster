import { expect, type Page } from '@playwright/test';
import { open, set, standsStill, test } from './demo.ts';

const SCREEN = 844;
const KEYBOARD = 336;

test.use({ viewport: { width: 390, height: SCREEN } });

const keyboardCovers = (page: Page, covered: number) =>
	page.evaluate((covered) => {
		const screen = window.visualViewport;
		if (!screen) throw new Error('No visual viewport');
		Object.defineProperty(screen, 'height', {
			configurable: true,
			get: () => window.innerHeight - covered
		});
		screen.dispatchEvent(new Event('resize'));
	}, covered);

const drawers = {
	'a single value': {
		show: (page: Page) =>
			page.getByRole('button', { name: 'Change "Capacity" row by row' }).click(),
		field: 'Capacity',
		button: 'Save and next'
	},
	'a filter': {
		show: async (page: Page) => {
			await page.getByRole('button', { name: 'Filter', exact: true }).click();
			await page.getByRole('option', { name: 'Coins per hour', exact: true }).click();
		},
		field: 'At most',
		button: /^Show \d+ rooms$/
	}
};

for (const [name, { show, field, button }] of Object.entries(drawers))
	test(`the drawer of ${name} stands above the keyboard of a phone`, async ({ page, start }) => {
		const { settled } = await open(page, await start({ ...set, bookings: [] }), { path: '/rooms' });
		await settled();
		await show(page);
		const drawer = page.locator('[data-slot=drawer-content]');
		const typed = drawer.getByLabel(field, { exact: true });
		await typed.focus();
		await standsStill(page);
		const endOf = (part: typeof drawer) =>
			part.evaluate((element) => Math.round(element.getBoundingClientRect().bottom));
		await expect.poll(() => endOf(drawer)).toBe(SCREEN);
		await keyboardCovers(page, KEYBOARD);
		await expect.poll(() => endOf(drawer)).toBe(SCREEN - KEYBOARD);
		await expect(typed).toBeInViewport({ ratio: 1 });
		expect(await endOf(typed)).toBeLessThan(SCREEN - KEYBOARD);
		expect(await endOf(drawer.getByRole('button', { name: button }))).toBeLessThan(
			SCREEN - KEYBOARD
		);
		await keyboardCovers(page, 0);
		await expect.poll(() => endOf(drawer)).toBe(SCREEN);
	});

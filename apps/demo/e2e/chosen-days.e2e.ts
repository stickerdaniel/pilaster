import { expect, type Locator } from '@playwright/test';
import { open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 12) };
const colorsOf = (day: Locator) =>
	day.evaluate((node) => {
		for (const change of node.getAnimations()) change.finish();
		const { backgroundColor, color } = getComputedStyle(node);
		return [backgroundColor, color];
	});

for (const look of ['light', 'dark'] as const)
	test(`both ends of a chosen span stand out in the ${look} look`, async ({ page, start }) => {
		await page.emulateMedia({ colorScheme: look });
		await open(page, await start(few), { path: '/bookings' });
		await page
			.getByRole('button', { name: /^Filter/ })
			.first()
			.click();
		await page.getByRole('option', { name: 'End', exact: true }).click();
		const days = page.getByRole('gridcell').getByRole('button');
		const chosen = page.getByRole('gridcell', { selected: true });
		const plain = await colorsOf(days.nth(20));
		await days.nth(9).click();
		await expect(chosen).toHaveCount(1);
		const alone = await colorsOf(days.nth(9));
		expect(alone[0]).not.toBe(plain[0]);
		await days.nth(12).click();
		await expect(chosen).toHaveCount(4);
		for (const end of [9, 12]) expect(await colorsOf(days.nth(end))).toEqual(alone);
		const between = await colorsOf(days.nth(10));
		expect(between[0]).not.toBe(alone[0]);
		expect(between[0]).not.toBe(plain[0]);
	});

for (const look of ['light', 'dark'] as const)
	test(`today keeps its color under the pointer in the ${look} look`, async ({ page, start }) => {
		await page.emulateMedia({ colorScheme: look });
		const { settled } = await open(page, await start(few), { path: '/bookings/calendar' });
		await settled(/./);
		const today = page.locator('[data-slot=calendar] [data-today]');
		await page.mouse.move(1, 1);
		const atRest = await colorsOf(today);
		await today.hover();
		await expect.poll(() => today.evaluate((day) => day.matches(':hover'))).toBe(true);
		expect(await colorsOf(today)).toEqual(atRest);
	});

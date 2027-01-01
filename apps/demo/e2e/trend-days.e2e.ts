import { expect } from '@playwright/test';
import { open, set, test } from './demo.ts';

const HOUR = 3_600_000;
const WORDS = 'today and the 29 days before';
const LABEL = 'End: Today and the 29 days before';

for (const [width, height] of [
	[1440, 900],
	[390, 844]
] as const)
	test(`the link of a trend leads to its bookings, and the filter shows their days at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		const now = Date.now();
		const ends = [-40 * 24, -5 * 24, -2 * 24, -1, 2].map((hours) => now + hours * HOUR);
		const bookings = set.bookings.slice(0, ends.length).map((booking, index) => {
			const end = ends[index] ?? now;
			return { ...booking, status: 'confirmed' as const, start: end - HOUR, end };
		});
		const { settled } = await open(page, await start({ ...set, bookings }), { path: '/overview' });
		const title = page.getByRole('link', { name: 'Bookings held over time' });
		const card = page.locator('section').filter({ has: title });
		await expect(card).toContainText('3bookings');
		await title.click();
		await expect(page).toHaveURL(new RegExp(`end=${WORDS.replaceAll(' ', '\\+')}`));
		await expect(page.locator('tbody tr')).toHaveCount(3);
		await settled();

		const address = page.url();
		const chip = page.getByRole('button', { name: LABEL, exact: true });
		await chip.click();
		const editor = page.getByRole('dialog', { name: 'End' });
		const [first, today] = await page.evaluate(() =>
			[29, 0].map((days) => {
				const day = new Date();
				day.setDate(day.getDate() - days);
				return day.toLocaleDateString('sv');
			})
		);
		await expect(editor.getByLabel('From')).toHaveValue(first ?? '');
		await expect(editor.getByLabel('To')).toHaveValue(today ?? '');
		const periods = editor.getByRole('group', { name: 'Periods' });
		await expect(periods.getByRole('button')).toHaveCount(12);
		await expect(periods.getByRole('button', { pressed: true })).toHaveCount(0);
		await expect(periods).not.toContainText('before');
		if (width === 1440)
			await expect(editor.getByRole('gridcell', { selected: true })).not.toHaveCount(0);
		await editor.getByLabel('From').focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Escape');
		await expect(editor).toBeHidden();
		expect(page.url()).toBe(address);

		await chip.click();
		await periods.getByRole('button', { name: 'Last 30 days' }).click();
		await expect(page).toHaveURL(/end=last\+30\+days/);
		await expect(periods.getByRole('button', { pressed: true })).toHaveText('Last 30 days');
		await expect(editor.getByLabel('From')).toHaveValue('');
	});

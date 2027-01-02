import { expect, type Page } from '@playwright/test';
import { atNow, block, CALENDAR, drawnWeek } from './calendar.ts';
import { open, set, test, visit } from './demo.ts';

const DAY_FIRST = {
	cell: /^\d{1,2} [A-Z][a-z]{2,3} \d{4}, \d{2}:\d{2}$/,
	hours: ['09:00', '14:00'],
	block: /^Client visit, .+, Loft, Monday,? 28 December, 12:00 – 14:30$/
};
const US = {
	cell: /^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s[AP]M$/,
	hours: ['9 AM', '2 PM'],
	block: /^Client visit, .+, Loft, Monday, December 28, 12 – 2:30pm$/
};

for (const [locale, form] of [
	['de-DE', DAY_FIRST],
	['en-GB', DAY_FIRST],
	['de', DAY_FIRST],
	['en-US', US]
] as const)
	test.describe(`a browser in ${locale}`, () => {
		test.use({ locale, timezoneId: 'Europe/Berlin', viewport: { width: 1440, height: 900 } });

		test('reads each day and time in the form of its region', async ({ page, start }) => {
			await atNow(page);
			const { settled } = await open(page, await start(drawnWeek));
			await settled();
			const heads = await page.getByRole('columnheader').allTextContents();
			const at = heads.indexOf('Start') + 1;
			expect(at).toBeGreaterThan(0);
			const times = await page.locator(`tbody tr td:nth-child(${at})`).allTextContents();
			expect(times.length).toBeGreaterThan(0);
			for (const time of times) expect(time).toMatch(form.cell);

			await visit(page, CALENDAR);
			await expect(block(page, form.block)).toBeVisible();
			const grid = page.getByRole('region', { name: /^Calendar, / });
			for (const hour of form.hours)
				await expect(grid.getByText(hour, { exact: true }).first()).toBeAttached();
		});
	});

const weekdayOf = async (page: Page, name: string) => {
	const grid = page.getByRole('dialog', { name: 'Due on' }).getByRole('grid');
	const day = grid.getByRole('button', { name, exact: true });
	const index = await day.evaluate((node) => {
		const cell = node.closest('[role=gridcell]');
		return [...(cell?.parentElement?.children ?? [])].indexOf(cell as Element);
	});
	return grid.getByRole('columnheader').nth(index).textContent();
};

test('the calendar of a filter begins its weeks with Monday', async ({ page, start }) => {
	await atNow(page);
	const demo = await start({ ...set, bookings: [] });
	await open(page, demo, { path: '/repairs?due=2026-12-09..2026-12-10' });
	await page.getByRole('button', { name: /^Due on: / }).click();
	const grid = page.getByRole('dialog', { name: 'Due on' }).getByRole('grid');
	await expect(grid.getByRole('columnheader').first()).toHaveText('Mo');
	expect(await weekdayOf(page, '7 Dec 2026')).toBe('Mo');
	expect(await weekdayOf(page, '13 Dec 2026')).toBe('Su');
	const day = (name: string) => grid.getByRole('button', { name, exact: true });
	await day('9 Dec 2026').focus();
	await page.keyboard.press('Home');
	await expect(day('7 Dec 2026')).toBeFocused();
	await page.keyboard.press('End');
	await expect(day('13 Dec 2026')).toBeFocused();
});

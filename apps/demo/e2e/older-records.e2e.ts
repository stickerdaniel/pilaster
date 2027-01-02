import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';

const FILE = 'e2e/harbour.html';

test.use({ timezoneId: 'UTC', viewport: { width: 1440, height: 900 } });

const cell = (page: Page, name: string, field: string) =>
	page.locator('tbody tr', { hasText: name }).locator(`[data-cell="${field}"]`);
const boat = (page: Page, id: string) => page.evaluate((id) => window.harbour.boat(id), id);

const fill = async (page: Page, name: string, field: string, value: string) => {
	await cell(page, name, field).focus();
	await page.keyboard.press('Enter');
	const input = page.locator('[data-cell-value] input');
	await input.fill(value);
	await input.press('Enter');
};

test('a cell of an old record saves its new value, and a stricter check speaks at the cell', async ({
	page
}) => {
	await openBoard(page, '/boats', FILE);
	await fill(page, 'Gull', 'crew', '3');
	await expect.poll(async () => (await boat(page, 'gull'))?.crew).toBe(3);
	await fill(page, 'Tern', 'berth', '');
	await expect(page.getByText('Enter a berth.').first()).toBeVisible();
	expect(await boat(page, 'tern')).toMatchObject({ berth: 'North' });
});

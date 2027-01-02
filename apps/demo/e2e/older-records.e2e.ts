import { expect, type Page } from '@playwright/test';
import { block } from './calendar.ts';
import { openBoard, test } from './demo.ts';

const FILE = 'e2e/harbour.html';
const WEEK = '/boats/calendar?view=week&day=2027-01-06';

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

const dragLater = async (page: Page, name: string) => {
	const entry = block(page, new RegExp(`^${name}, `));
	await entry.scrollIntoViewIfNeeded();
	const box = await entry.boundingBox();
	if (!box) throw new Error(`${name} has no place in the calendar`);
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x, y + box.height * 3, { steps: 6 });
	await page.mouse.up();
};

test('a person moves an old record in the calendar', async ({ page }) => {
	await openBoard(page, WEEK, FILE);
	await dragLater(page, 'Gull');
	await expect(block(page, 'Gull, Wednesday, January 6, 12 – 1pm')).toBeVisible();
	await expect
		.poll(() => boat(page, 'gull'))
		.toMatchObject({ berth: '', crew: 0, start: Date.UTC(2027, 0, 6, 12) });
});

test('a person moves a record with a text in two languages in the calendar', async ({ page }) => {
	await openBoard(page, WEEK, FILE);
	await dragLater(page, 'Tern');
	await expect.poll(async () => (await boat(page, 'tern'))?.start).toBe(Date.UTC(2027, 0, 6, 14));
});

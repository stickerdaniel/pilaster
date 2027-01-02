import { expect, type Page } from '@playwright/test';
import { holdBack, open, quotedSet, set, tabTo, test } from './demo.ts';

const eight = {
	...quotedSet,
	bookings: set.bookings.slice(0, 8),
	repairs: set.repairs.slice(0, 8).map((repair) => ({ ...repair, archived: false }))
};

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const boxes = (page: Page) => page.locator('tbody').getByRole('checkbox');
const ticked = (page: Page) => page.locator('tbody').getByRole('checkbox', { checked: true });
const status = (page: Page) => page.getByRole('status').filter({ hasText: 'selected' });
const headBox = (page: Page) => page.getByRole('checkbox', { name: 'Select all rows' });

for (const width of [1440, 390])
	test(`a person selects with Shift, Space and Ctrl A at ${width} px`, async ({ page, start }) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(eight), { path: '/repairs' });
		await expect(boxes(page)).toHaveCount(8);
		await boxes(page).nth(1).click();
		await boxes(page)
			.nth(4)
			.click({ modifiers: ['Shift'] });
		await expect(ticked(page)).toHaveCount(4);
		await expect(status(page)).toHaveText('4 of 8 repairs selected');
		expect(await page.evaluate(() => String(getSelection()))).toBe('');
		await expect(boxes(page).nth(4)).toBeFocused();

		await page.keyboard.press('Space');
		await expect(ticked(page)).toHaveCount(3);
		await expect(headBox(page)).toHaveAttribute('aria-checked', 'mixed');
		await page.keyboard.press('Control+a');
		await expect(ticked(page)).toHaveCount(0);
		await page.keyboard.press('Control+a');
		await expect(ticked(page)).toHaveCount(8);
		await expect(headBox(page)).toBeChecked();
		expect(await page.evaluate(() => String(getSelection()))).toBe('');

		await tabTo(boxes(page).first());
		await page.keyboard.press('Space');
		await expect(status(page)).toHaveText('7 of 8 repairs selected');
		await boxes(page)
			.nth(2)
			.click({ modifiers: ['Shift'] });
		await expect(status(page)).toHaveText('5 of 8 repairs selected');
		await expect(boxes(page).nth(2)).not.toBeChecked();
		await tabTo(headBox(page));
		await page.keyboard.press('Space');
		await expect(ticked(page)).toHaveCount(0);
		await expect(headBox(page)).toBeFocused();
		await expect(status(page)).toHaveCount(0);
		await page.keyboard.press('Space');
		await expect(status(page)).toHaveText('8 of 8 repairs selected');
	});

for (const [way, selectAll] of [
	['the box', (page: Page) => headBox(page).click()],
	['Ctrl A', (page: Page) => page.keyboard.press('Control+a')]
] as const)
	test(`a person selects all rows with ${way} before the list has its number`, async ({
		page,
		start
	}) => {
		const number = await holdBack(page, 'RepairCount');
		await open(page, await start(eight), { path: '/repairs' });
		await expect(boxes(page)).toHaveCount(8);
		await expect.poll(() => number.held.length).toBeGreaterThan(0);
		await boxes(page).first().focus();
		await selectAll(page);
		await expect(page.getByRole('status').filter({ hasText: /^All repairs$/ })).toBeVisible();
		await expect(ticked(page)).toHaveCount(8);
		await expect(headBox(page)).toBeChecked();
		await boxes(page).first().click();
		await expect(headBox(page)).toHaveAttribute('aria-checked', 'mixed');
		await boxes(page).first().click();
		number.release();
		await expect(status(page)).toHaveText('8 of 8 repairs selected');
		await expect(headBox(page)).toBeChecked();
	});

test('a click beside a box ticks it, and the focus returns from the question to Actions', async ({
	page,
	full
}) => {
	await open(page, full, { path: '/repairs' });
	const cell = page.locator('tbody tr').nth(2).getByRole('gridcell').first();
	await cell.click({ position: { x: 3, y: 3 } });
	await expect(ticked(page)).toHaveCount(1);
	await expect(page).toHaveURL(/\/repairs$/);
	await button(page, 'Actions for 1 selected repair').click();
	await page.getByRole('menuitem', { name: 'Archive 1 repair' }).click();
	const question = page.getByRole('dialog', { name: 'Archive 1 repair' });
	await expect(question).toContainText('1 selected repair');
	await page.keyboard.press('Escape');
	await expect(question).toHaveCount(0);
	await expect(button(page, 'Actions for 1 selected repair')).toBeFocused();
});

test('actions on many that do not load say so, and the rows stay ticked', async ({
	page,
	start
}) => {
	await page.route('**/assets/selected-*.js', (route) => route.abort());
	await open(page, await start(eight), { path: '/repairs' });
	await boxes(page).first().click();
	await expect(
		page.getByRole('status').filter({ hasText: 'The actions did not arrive.' })
	).toHaveText('The actions did not arrive. Reload the page to try again.');
	await expect(ticked(page)).toHaveCount(1);
});

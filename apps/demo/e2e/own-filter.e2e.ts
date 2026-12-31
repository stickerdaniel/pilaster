import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';

const FILE = 'e2e/lending.html';
const option = (page: Page, name: string) => page.getByRole('option', { name, exact: true });
const rows = (page: Page) => page.locator('tbody tr');

for (const [width, height] of [
	[1440, 900],
	[390, 844]
] as const) {
	test(`one choice is a yes in the bar, with the mouse and the keyboard, at ${width} px`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height });
		await openBoard(page, '/lent', FILE);
		const due = page.getByRole('combobox', { name: 'Due' });
		await expect(due).toHaveText('Due: any');
		await expect(rows(page)).toHaveCount(3);
		await due.click();
		await expect(page.getByRole('option')).toHaveText(['Due: any', 'Overdue']);
		await option(page, 'Overdue').click();
		await expect(page).toHaveURL(/\/lent\?Late=overdue$/);
		await expect(due).toHaveText('Overdue');
		await expect(rows(page)).toHaveCount(2);

		await due.focus();
		await page.keyboard.press('Enter');
		await expect(option(page, 'Overdue')).toBeVisible();
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/lent$/);
		await expect(due).toHaveText('Due: any');
		await expect(rows(page)).toHaveCount(3);
	});

	test(`one choice is a yes in the popup, with the mouse and the keyboard, at ${width} px`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height });
		await openBoard(page, '/loans', FILE);
		await expect(rows(page)).toHaveCount(4);
		await page.keyboard.press('f');
		const find = page.getByRole('combobox', { name: 'Find a filter' });
		await find.fill('due');
		await find.press('Enter');
		const editor = page.getByRole('dialog', { name: 'Due' });
		await expect(editor.getByRole('option')).toHaveText(['Overdue']);
		const choices = editor.getByRole('combobox');
		await choices.press('ArrowDown');
		await choices.press('Enter');
		await expect(page).toHaveURL(/\/loans\?Late=overdue$/);
		await expect(option(page, 'Overdue')).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('Escape');
		await expect(editor).toBeHidden();
		await expect(rows(page)).toHaveCount(2);

		await page.getByRole('button', { name: 'Due: Overdue', exact: true }).click();
		await option(page, 'Overdue').click();
		await expect(page).toHaveURL(/\/loans$/);
		await expect(rows(page)).toHaveCount(4);
	});
}

test('a loan that an edit takes out of the filter stays, and the list says that it no longer fits', async ({
	page
}) => {
	await openBoard(page, '/loans?Keeper=mine', FILE);
	await rows(page).first().locator('[data-cell="holder"]').focus();
	await page.keyboard.press('Enter');
	await page.locator('[data-cell-value] input').fill('Cleo Crane');
	await page.keyboard.press('Enter');
	await expect(page.getByText('1 loan no longer fits.')).toBeVisible();
	await expect(rows(page)).toHaveCount(1);
});

test('a list by "Without a booking" loses the room for which the person saves a booking', async ({
	page
}) => {
	await openBoard(page, '/rooms?Booked=none', 'e2e/hostel.html');
	await expect(rows(page)).toHaveText([/Cellar/]);
	await page.getByRole('link', { name: 'Cellar' }).click();
	await page.getByRole('button', { name: 'New booking' }).click();
	const form = page.getByRole('dialog', { name: 'New booking' });
	await form.getByRole('textbox', { name: 'Guest' }).fill('Dana Dean');
	await form.getByRole('button', { name: /^Create/ }).click();
	await expect(form).toBeHidden();
	await page.goBack();
	await expect(page).toHaveURL(/\/rooms\?Booked=none$/);
	await expect(rows(page)).toHaveText(['No results.']);
});

test('an open list by "Without a booking" loses the room whose booking the person brings back', async ({
	page
}) => {
	await openBoard(page, '/bookings/first', 'e2e/hostel.html');
	await page.getByRole('button', { name: 'Archive' }).click();
	await page.getByRole('link', { name: 'Rooms' }).first().click();
	await page.getByRole('combobox', { name: 'Bookings' }).click();
	await option(page, 'Without a booking').click();
	await expect(rows(page)).toHaveText([/Attic/, /Cellar/]);
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(rows(page)).toHaveText([/Cellar/]);
});

import { expect } from '@playwright/test';
import { openBoard, test } from './demo.ts';

test('a lesson that a cell turns into a trip starts in the house, though a trip needs a place', async ({
	page
}) => {
	await openBoard(page, '/outings', 'e2e/school.html');
	const row = page.getByRole('row', { name: /Maths/ });
	const kind = row.locator('[data-cell="kind"]');
	await expect(kind).toHaveText('A lesson');
	await kind.focus();
	await page.keyboard.press('Enter');
	await page.getByRole('option', { name: 'A trip' }).click();
	await expect(page.getByText('Kind of Maths saved', { exact: true })).toBeVisible();
	await expect(kind).toHaveText('A trip');
	await row.getByRole('link', { name: 'Maths' }).click();
	await expect(page.getByRole('main')).toContainText('In the house');
});

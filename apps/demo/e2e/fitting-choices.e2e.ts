import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';

const PAGE = 'e2e/campus.html';
const cell = (page: Page, field: string) => page.locator(`tbody [data-cell="${field}"]`);
const openCell = async (page: Page, field: string) => {
	await cell(page, field).focus();
	await page.keyboard.press('Enter');
};

test('another building in a cell is refused while the room of the old one stays', async ({
	page
}) => {
	await openBoard(page, '/courses', PAGE);
	await openCell(page, 'buildingId');
	await page.getByRole('option', { name: 'South' }).click();
	await expect(cell(page, 'buildingId')).toHaveText(/South/);
	await expect(
		page.getByText(/Lab does not fit the building\. Choose a room/).first()
	).toBeVisible();
	await openCell(page, 'roomId');
	await expect(page.getByRole('option')).toHaveText(['None', 'Aula', 'Lab']);
});

import { expect } from '@playwright/test';
import { openBoard, test } from './demo.ts';

test('the way back to a day whose secret is needed says which one to enter', async ({ page }) => {
	await openBoard(page, '/mailboxes/info', 'e2e/mailboxes.html');
	await page
		.getByRole('button', { name: /^Go back to this/ })
		.first()
		.click();
	const dialog = page.getByRole('dialog', { name: /^Go back to / });
	await expect(dialog.getByText('Door code will stay as it is today.')).toBeVisible();
	await dialog.getByRole('button', { name: /^Bring back/ }).click();
	await expect(dialog.getByRole('alert')).toContainText('Enter a door code.');
	expect(await page.evaluate(() => window.post.door())).toBe('key');
});

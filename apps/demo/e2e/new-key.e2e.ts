import { expect } from '@playwright/test';
import { open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };

test('C opens an empty form over the list, and stays a letter in every field', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start(few), { path: '/rooms' });
	await settled();
	const search = page.getByRole('searchbox', { name: 'Search rooms' });
	await search.pressSequentially('c');
	await expect(search).toHaveValue('c');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await search.fill('');
	await search.blur();
	await page.keyboard.press('ControlOrMeta+c');
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await page.keyboard.press('c');
	const form = page.getByRole('dialog', { name: 'New room' });
	const name = form.getByRole('textbox', { name: 'Name', exact: true });
	await expect(name).toBeFocused();
	await expect(name).toHaveValue('');
	await page.keyboard.type('Attic');
	await form.getByRole('button', { name: 'Cancel' }).focus();
	await page.keyboard.press('c');
	await expect(name).toHaveValue('Attic');
	await expect(page.getByRole('dialog')).toHaveCount(1);
});

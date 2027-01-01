import { expect, type Page } from '@playwright/test';
import { open, test, visit } from './demo.ts';

test('a person who opens the address of a form types into its first field at once', async ({
	page,
	full
}) => {
	await open(page, full, { path: '/quotes' });
	const quote = await page.locator('[data-row-link]').first().getAttribute('href');
	await visit(page, `${quote}/edit`);
	const price = page.getByRole('textbox', { name: 'Price' });
	await expect(price).toBeEditable();
	await expect(price).toBeFocused();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('12.50');
	await expect(price).toHaveValue('12.50');
});

const holdFields = async (page: Page) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	await page.route('**/assets/late-inputs*.js', async (route) => {
		await promise;
		await route.continue();
	});
	return resolve;
};

const early = (page: Page) => page.getByRole('textbox', { name: 'Details' });
const firstKey = (page: Page) => page.getByRole('textbox', { name: 'Key' }).first();

test('a person in a field whose code still loads stays in it', async ({ page, few }) => {
	const release = await holdFields(page);
	await open(page, few, { path: '/locations/1/edit' });
	await early(page).click();
	await expect(early(page)).toBeFocused();
	release();
	await expect(firstKey(page)).toBeFocused();
});

test('a person who left a field whose code still loads stays where they went', async ({
	page,
	few
}) => {
	const release = await holdFields(page);
	await open(page, few, { path: '/locations/1/edit' });
	await early(page).click();
	const name = page.getByRole('textbox', { name: 'Name' }).first();
	await name.click();
	release();
	await expect(firstKey(page)).toBeVisible();
	await expect(name).toBeFocused();
});

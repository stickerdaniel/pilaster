import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ORIGIN = 'http://localhost';
const DIST = join(import.meta.dirname, '../dist');

const openGallery = async (page: Page) => {
	await page.route(`${ORIGIN}/**`, (route) =>
		route.fulfill({ path: join(DIST, new URL(route.request().url()).pathname) })
	);
	await page.goto(`${ORIGIN}/e2e/gallery.html`);
	return page.getByRole('region', { name: 'Empty' });
};

test('Copy on an id cell fills the clipboard', async ({ page, context, browserName }) => {
	if (browserName === 'chromium') await context.grantPermissions(['clipboard-write']);
	const form = await openGallery(page);
	const cell = page.locator('[data-part=id-cell-0]');
	const height = (await cell.boundingBox())?.height;
	await cell.hover();
	await cell.getByRole('button', { name: 'Copy ID' }).click();
	await expect(cell.getByRole('status')).toHaveText('Copied');
	expect((await cell.boundingBox())?.height).toBe(height);
	await form.getByLabel('Title').focus();
	await page.keyboard.press('ControlOrMeta+V');
	await expect(form.getByLabel('Title')).toHaveValue('b-4711-08e2-44c1');
});

test('a copy button in a wide list does not widen the page of a phone', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openGallery(page);
	await expect(page.locator('[data-part=id-display-0]')).toHaveCount(1);
	const { scrollWidth, clientWidth } = await page.evaluate(() => {
		const { scrollWidth, clientWidth } = document.documentElement;
		return { scrollWidth, clientWidth };
	});
	expect(scrollWidth).toBe(clientWidth);
});

test('at the limit no further letter enters', async ({ page }) => {
	const form = await openGallery(page);
	const title = form.getByLabel('Title');
	await title.pressSequentially('x'.repeat(39));
	await expect(form.getByText('1 character left')).toBeVisible();
	await title.pressSequentially('yz');
	await expect(title).toHaveValue(`${'x'.repeat(39)}y`);
	await expect(form.getByText('0 characters left', { exact: true })).toBeVisible();
});

test('the keyboard alone finds a record that the first answer lacks', async ({ page }) => {
	const form = await openGallery(page);
	const author = form.getByRole('combobox', { name: 'Author', exact: true });
	await author.press('Enter');
	await expect(page.getByRole('combobox', { name: 'Search author' })).toBeFocused();
	await page.keyboard.type('hugo fair');
	await expect(page.getByRole('option')).toHaveText(['HFHugo Fairfax']);
	await page.keyboard.press('Enter');
	await expect(author).toHaveText('HFHugo Fairfax');
	await expect(author).toBeFocused();
});

test('a picker with few records shows no search and works with the arrow keys', async ({
	page
}) => {
	const form = await openGallery(page);
	const shelf = form.getByRole('combobox', { name: 'Shelf', exact: true });
	await shelf.press('Enter');
	await expect(page.getByRole('option')).toHaveCount(3);
	await expect(page.getByRole('combobox', { name: 'Search shelf' })).toHaveAttribute(
		'inputmode',
		'none'
	);
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(shelf).toHaveText('Reading room');
});

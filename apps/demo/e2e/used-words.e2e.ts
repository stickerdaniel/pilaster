import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { openBoard, tabTo, test } from './demo.ts';
import { catchPickers } from './picker.ts';

const FILE = 'e2e/lodge.html';
const PHONE = { width: 390, height: 844 };

const form = (page: Page) => page.getByRole('dialog', { name: 'New guest' });
const field = (within: Page | Locator, name: string) =>
	within.getByLabel(new RegExp(`^${name}( \\(optional\\))?$`));
const offers = (page: Page) => page.getByRole('option');
const discard = (page: Page) => page.getByRole('alertdialog', { name: 'Discard what you typed?' });
const cell = (page: Page, row: string) => page.locator(`[data-cell=city][data-row=${row}]`);
const asked = (page: Page) => page.evaluate(() => window.lodge.asked());
const lastAsked = async (page: Page) => (await asked(page)).at(-1);
const cityOf = (page: Page, id: string) => page.evaluate((id) => window.lodge.cityOf(id), id);

const openForm = async (page: Page, person?: string) => {
	await openBoard(page, '/guests/new', FILE, person);
	await field(form(page), 'Name').fill('Ivo');
	await expect(field(form(page), 'City')).toHaveRole('combobox');
	await field(form(page), 'City').focus();
};

test('Enter sends the text that was typed, with the offers open, and takes the one that is marked', async ({
	page
}) => {
	await openForm(page);
	const city = field(form(page), 'City');
	await page.keyboard.type('ber');
	await expect(offers(page)).toHaveText(['Berlin', 'Bern', 'Bergen', 'Oberberg']);
	await expect(form(page).getByRole('status').filter({ hasText: '4 suggestions' })).toHaveCount(1);
	await expect(city).toHaveValue('ber');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(offers(page).nth(1)).toHaveAttribute('data-highlighted', '');
	await expect(city).toHaveValue('ber');
	await page.keyboard.press('Enter');
	await expect(city).toHaveValue('Bern');
	await expect(city).toBeFocused();
	await expect(offers(page)).toHaveCount(0);
	await city.fill('Berl');
	await expect(offers(page)).toHaveText(['Berlin']);
	await page.keyboard.press('Enter');
	await expect(form(page)).toHaveCount(0);
	await expect(page.getByRole('row').filter({ hasText: 'Ivo' })).toContainText('Berl');
	await expect(page.getByRole('row').filter({ hasText: 'Ivo' })).not.toContainText('Berlin');
});

test('Escape closes the offers first and then the form, and a late answer opens nothing', async ({
	page
}) => {
	await openForm(page);
	const city = field(form(page), 'City');
	await page.keyboard.type('ber');
	await expect(offers(page)).toHaveCount(4);
	await page.keyboard.press('Escape');
	await expect(offers(page)).toHaveCount(0);
	await expect(city).toHaveValue('ber');
	await expect(discard(page)).toHaveCount(0);
	await page.evaluate(() => window.lodge.hold());
	await page.keyboard.type('l');
	await expect.poll(() => lastAsked(page)).toBe('berl');
	await page.keyboard.press('Tab');
	await expect(field(form(page), 'Street')).toBeFocused();
	await page.evaluate(() => window.lodge.answer());
	await field(form(page), 'Street').fill('hill');
	await expect(offers(page)).toHaveText(['Hill Road']);
	await expect(city).toHaveValue('berl');
	await expect(city).toHaveAttribute('aria-expanded', 'false');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	await expect(discard(page)).toBeVisible();
});

test('an answer that comes while the person types leaves the letters and the place in them', async ({
	page
}) => {
	await openForm(page);
	const city = field(form(page), 'City');
	await page.evaluate(() => window.lodge.hold());
	await page.keyboard.type('brlin');
	await expect.poll(() => lastAsked(page)).toBe('brlin');
	for (let at = 0; at < 4; at += 1) await page.keyboard.press('ArrowLeft');
	await page.evaluate(() => window.lodge.answer());
	await page.keyboard.type('e');
	await expect(offers(page)).toHaveCount(0);
	await expect(city).toHaveValue('berlin');
	await expect(offers(page)).toHaveText(['Berlin']);
	await page.keyboard.type('X');
	await expect(city).toHaveValue('beXrlin');
});

test('a person who types before the code of the offers is there keeps the text, the focus and the place in it', async ({
	page
}) => {
	const gate = Promise.withResolvers<void>();
	await openBoard(page, '/guests', FILE);
	await page.route('**/assets/*.js', async (route) => {
		const { pathname } = new URL(route.request().url());
		if ((await readFile(join(DIST, pathname), 'utf8')).includes('TakeCaret')) await gate.promise;
		return route.fallback();
	});
	await page.getByRole('button', { name: 'New guest' }).click();
	const city = field(form(page), 'City');
	await city.focus();
	await page.keyboard.type('brl');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await expect(city).toHaveRole('textbox');
	gate.resolve();
	await expect(city).toHaveRole('combobox');
	await expect(city).toBeFocused();
	await page.keyboard.type('e');
	await expect(city).toHaveValue('berl');
	await expect(offers(page)).toHaveText(['Berlin']);
});

test('a person who does not see the street of each guest types it without offers', async ({
	page,
	context
}) => {
	const street = (page: Page) => field(form(page), 'Street');
	await openForm(page, '1');
	await street(page).fill('hi');
	await expect(offers(page)).toHaveText(['Hill Road', 'High Street', 'Hidden Lane']);
	const other = await context.newPage();
	await openForm(other, '10');
	for (const text of ['hi', 'hidden', 'nobody has it']) {
		await street(other).fill(text);
		await expect.poll(() => lastAsked(other)).toBe(text);
	}
	await expect(street(other)).toHaveAttribute('aria-expanded', 'false');
	await expect(street(other)).not.toHaveAttribute('aria-invalid', 'true');
	await expect(other.getByRole('listbox')).toHaveCount(0);
	await expect(other.getByRole('alert')).toHaveCount(0);
	await street(other).press('Enter');
	await expect(form(other)).toHaveCount(0);
	await expect(other.getByRole('row').filter({ hasText: 'Ivo' })).toHaveCount(1);
});

test('in a row of the list, Enter saves the text as typed or the offer that is marked, and goes on', async ({
	page
}) => {
	await openBoard(page, '/guests', FILE);
	await expect(cell(page, 'ada')).toContainText('Berlin');
	await tabTo(cell(page, 'ada'));
	await page.keyboard.press('Enter');
	await page.keyboard.type('Berge');
	await expect(offers(page)).toHaveText(['Bergen']);
	await page.keyboard.press('Enter');
	await expect(cell(page, 'bela').locator('input')).toBeFocused();
	await expect.poll(() => cityOf(page, 'ada')).toBe('Berge');
	await page.keyboard.type('ober');
	await expect(offers(page)).toHaveText(['Oberberg']);
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(cell(page, 'cleo').locator('input')).toBeFocused();
	await expect.poll(() => cityOf(page, 'bela')).toBe('Oberberg');
	await page.keyboard.type('Bern');
	await page.keyboard.press('Tab');
	await expect.poll(() => cityOf(page, 'cleo')).toBe('Bern');
});

test('an import offers nothing', async ({ page, browserName }) => {
	await catchPickers(page, browserName);
	await openBoard(page, '/guests/import', FILE);
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Choose file' }).click()
	]);
	await chooser.setFiles({
		name: 'guests.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from('Name,City,Street,Note\nIvo,Berl,Hill,none')
	});
	await page.getByRole('button', { name: 'Check 1 row' }).click();
	await expect(page.getByRole('button', { name: 'Import 1 row' })).toBeVisible();
	expect(await asked(page)).toEqual([]);
});

test.describe('on a phone', () => {
	test.use({ viewport: PHONE });

	test('the offers fit the screen and a tap takes one', async ({ page }) => {
		await openForm(page);
		const city = field(form(page), 'City');
		await page.keyboard.type('ber');
		await expect(offers(page)).toHaveCount(4);
		const [list, input] = [await page.getByRole('listbox').boundingBox(), await city.boundingBox()];
		expect(list?.width).toBeCloseTo(input?.width ?? 0, 0);
		expect((list?.x ?? 0) + (list?.width ?? 0)).toBeLessThanOrEqual(PHONE.width);
		await offers(page).nth(2).click();
		await expect(city).toHaveValue('Bergen');
		await expect(offers(page)).toHaveCount(0);
	});
});

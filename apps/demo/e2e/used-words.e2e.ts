import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { devices, expect, type Locator, type Page } from '@playwright/test';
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

const compose = async (page: Page, text: string) => {
	const keys = await page.context().newCDPSession(page);
	const say = (letters: string) =>
		keys.send('Input.imeSetComposition', {
			text: letters,
			selectionStart: letters.length,
			selectionEnd: letters.length
		});
	for (let at = 1; at <= text.length; at += 1) await say(text.slice(0, at));
	return { say, keep: (letters: string) => keys.send('Input.insertText', { text: letters }) };
};

test('the letters of an input method are the text, and get offers, before the word ends', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Only Chromium has newCDPSession, which composes letters');
	await openForm(page);
	const city = field(form(page), 'City');
	const word = await compose(page, 'be');
	await expect(offers(page)).toHaveText(['Berlin', 'Bern', 'Bergen', 'Oberberg']);
	await expect(city).toHaveValue('be');
	await word.say('berl');
	await expect(offers(page)).toHaveText(['Berlin']);
	await expect(city).toHaveValue('berl');
	await page.keyboard.press('Enter');
	await expect(form(page)).toHaveCount(0);
	const row = page.getByRole('row').filter({ hasText: 'Ivo' });
	await expect(row).toContainText('berl');
});

test('an offer that a person takes in the middle of a word is saved', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Only Chromium has newCDPSession, which composes letters');
	await openForm(page);
	const city = field(form(page), 'City');
	const word = await compose(page, 'ber');
	await offers(page).nth(1).click();
	await expect(city).toHaveValue('Bern');
	await expect(offers(page)).toHaveCount(0);
	await expect(city).toBeFocused();
	await word.say('d');
	await word.keep('d');
	await expect(city).toHaveValue('Bernd');
	await page.keyboard.press('Backspace');
	await field(form(page), 'Note').click();
	await expect(city).toHaveValue('Bern');
	await page.keyboard.press('Enter');
	await expect(form(page)).toHaveCount(0);
	await expect(page.getByRole('row').filter({ hasText: 'Ivo' })).toContainText('Bern');
	expect(await asked(page)).not.toContain('Bern');
});

test('an offer that a person takes after the keyboard opened the word again is saved', async ({
	page
}) => {
	await openForm(page);
	const city = field(form(page), 'City');
	await page.keyboard.type('ber');
	await expect(offers(page)).toHaveCount(4);
	const tell = (name: 'compositionstart' | 'compositionend') =>
		city.evaluate(
			(input, name) => input.dispatchEvent(new CompositionEvent(name, { bubbles: true })),
			name
		);
	await tell('compositionstart');
	await offers(page).nth(1).click();
	await expect(offers(page)).toHaveCount(0);
	await tell('compositionend');
	await expect(city).toHaveValue('Bern');
	await page.keyboard.press('Enter');
	await expect(form(page)).toHaveCount(0);
	await expect(page.getByRole('row').filter({ hasText: 'Ivo' })).toContainText('Bern');
});

test('a browser that fills in several fields opens no offers', async ({ page }) => {
	await openForm(page);
	await field(form(page), 'Name').focus();
	for (const [name, text] of [
		['City', 'Ber'],
		['Street', 'Hi']
	] as const)
		await field(form(page), name).evaluate((input: HTMLInputElement, text) => {
			input.value = text;
			input.dispatchEvent(new Event('input', { bubbles: true }));
		}, text);
	await field(form(page), 'City').focus();
	await page.keyboard.press('End');
	await page.keyboard.type('l');
	await expect(offers(page)).toHaveText(['Berlin']);
	expect(await asked(page)).toEqual(['Berl']);
	await expect(field(form(page), 'Street')).toHaveValue('Hi');
});

const twoFrames = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<void>((passed) =>
				requestAnimationFrame(() => requestAnimationFrame(() => passed()))
			)
	);

const holdCode = async (page: Page) => {
	const gate = Promise.withResolvers<void>();
	let held = '';
	await page.route('**/assets/*.js', async (route) => {
		const { pathname } = new URL(route.request().url());
		if ((await readFile(join(DIST, pathname), 'utf8')).includes('TakeCaret')) {
			held = pathname;
			await gate.promise;
		}
		return route.fallback();
	});
	return {
		arrives: async () => {
			await expect.poll(() => held).not.toBe('');
			gate.resolve();
			await page.evaluate((file) => import(file), held);
		}
	};
};

test('a person who types before the code of the offers is there keeps the text, the focus and the place in it', async ({
	page
}) => {
	await openBoard(page, '/guests', FILE);
	const code = await holdCode(page);
	await page.getByRole('button', { name: 'New guest' }).click();
	const city = field(form(page), 'City');
	await city.focus();
	await page.keyboard.type('brl');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await expect(city).toHaveRole('textbox');
	await code.arrives();
	await expect(city).toHaveRole('combobox');
	await expect(city).toBeFocused();
	await page.keyboard.type('e');
	await expect(city).toHaveValue('berl');
	await expect(offers(page)).toHaveText(['Berlin']);
});

test('a word that is composed while the code of the offers arrives stays one word', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Only Chromium has newCDPSession, which composes letters');
	await openBoard(page, '/guests', FILE);
	const code = await holdCode(page);
	await page.getByRole('button', { name: 'New guest' }).click();
	const city = field(form(page), 'City');
	await city.focus();
	const word = await compose(page, 'be');
	await expect(city).toHaveRole('textbox');
	await code.arrives();
	await word.say('ber');
	await word.say('berl');
	await expect(city).toHaveValue('berl');
	await word.keep('berl');
	await expect(city).toHaveValue('berl');
	await expect(city).toHaveRole('combobox');
	await expect(city).toBeFocused();
	await page.keyboard.type('i');
	await expect(offers(page)).toHaveText(['Berlin']);
	await expect(city).toHaveValue('berli');
});

test('syllables that follow each other while the code of the offers arrives stay as they are', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Only Chromium has newCDPSession, which composes letters');
	await openBoard(page, '/guests', FILE);
	const code = await holdCode(page);
	await page.getByRole('button', { name: 'New guest' }).click();
	const city = field(form(page), 'City');
	await city.focus();
	const word = await compose(page, '하');
	await code.arrives();
	for (const [syllable, next] of [
		['하', '나'],
		['난', '다']
	] as const) {
		await word.say(syllable);
		await Promise.all([word.keep(syllable), word.say(next)]);
		await twoFrames(page);
	}
	await word.keep('다');
	await expect(city).toHaveRole('combobox');
	await expect(city).toHaveValue('하난다');
	await expect(city).toBeFocused();
});

test('a row of the list stays open when the code of the offers arrives', async ({ page }) => {
	await openBoard(page, '/guests', FILE);
	const code = await holdCode(page);
	await tabTo(cell(page, 'ada'));
	await page.keyboard.press('Enter');
	const input = cell(page, 'ada').locator('input');
	await page.keyboard.type('Obe');
	await expect(input).toHaveRole('textbox');
	await code.arrives();
	await expect(input).toHaveRole('combobox');
	await expect(input).toBeFocused();
	await page.keyboard.type('r');
	await expect(input).toHaveValue('Ober');
	await expect(offers(page)).toHaveText(['Oberberg']);
	await page.keyboard.press('Enter');
	await expect.poll(() => cityOf(page, 'ada')).toBe('Ober');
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
	test.use({ viewport: PHONE, hasTouch: true, userAgent: devices['Pixel 7'].userAgent });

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

	test('a tap in the middle of a word saves the offer in a cell', async ({ page, browserName }) => {
		test.skip(
			browserName !== 'chromium',
			'Only Chromium has newCDPSession, which composes letters'
		);
		await openBoard(page, '/guests', FILE);
		await page.getByRole('button', { name: 'Change "City" row by row' }).click();
		const city = field(page.locator('[data-slot=drawer-content]'), 'City');
		await expect(city).toHaveRole('combobox');
		await expect(city).toBeFocused();
		await page.keyboard.press('ControlOrMeta+A');
		await compose(page, 'ober');
		await offers(page).first().tap();
		await expect(city).toHaveValue('Oberberg');
		await page.getByRole('button', { name: 'Save and next' }).tap();
		await expect.poll(() => cityOf(page, 'ada')).toBe('Oberberg');
	});
});

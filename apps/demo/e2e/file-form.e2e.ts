import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { dataSheet } from '../src/parts/data-sheet.ts';
import { firstFocus, open, set, test, type Demo } from './demo.ts';
import { openByClick } from './picker.ts';

const PDF = 'application/pdf';
const NAME = 'Rechnung März.pdf';
const bill = { name: NAME, mimeType: PDF, buffer: Buffer.from(dataSheet) };
const partCalled = (wanted: string) => set.parts.find(({ name }) => name === wanted)?.id ?? '';
const HINGE = partCalled('Hinge');

const recordOf = async ({ client }: Demo, id: string) =>
	(await Effect.runPromise(client.PartDetails({ id })))?.record;

const sheetIn = (page: Page) => page.getByRole('group', { name: 'Data sheet (optional)' });
const rowsIn = (page: Page) => sheetIn(page).getByRole('listitem');

const choose = async (page: Page, button: Locator, file: typeof bill) => {
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
	await chooser.setFiles(file);
};

const holdUploads = async (page: Page) => {
	const gate = Promise.withResolvers<void>();
	await page.route('**/api/files?*', async (route) => {
		if (route.request().method() === 'PUT') await gate.promise;
		return route.continue();
	});
	return gate.resolve;
};

test.beforeEach(async ({ page, browserName }) => {
	if (browserName === 'webkit') await page.addInitScript(openByClick);
});

test('a person puts a file on a record and opens it under its name', async ({
	page,
	few
}, info) => {
	const { settled } = await open(page, few, { path: `/parts/${HINGE}/edit` });
	await settled();
	await firstFocus(page);
	await page.screenshot({ path: info.outputPath('empty.png') });
	const release = await holdUploads(page);
	await choose(page, sheetIn(page).getByRole('button', { name: 'Choose file' }), bill);
	await expect(rowsIn(page)).toContainText('0 %');
	await page.screenshot({ path: info.outputPath('sending.png') });
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Saving starts after it.')).toBeVisible();
	await page.screenshot({ path: info.outputPath('waits.png') });
	release();
	await expect(page.getByRole('dialog', { name: 'Edit Hinge' })).toBeHidden();
	await page.screenshot({ path: info.outputPath('saved.png') });
	const stored = await recordOf(few, HINGE);
	expect(stored?.dataSheet).toMatchObject({ name: NAME, type: PDF, size: dataSheet.length });

	const main = page.getByRole('main');
	const [opened] = await Promise.all([
		page.waitForEvent('download'),
		main.getByRole('button', { name: `Download ${NAME}` }).click()
	]);
	expect(opened.suggestedFilename()).toBe(NAME);
	expect(bill.buffer.equals(await readFile(await opened.path()))).toBe(true);
	await page.screenshot({ path: info.outputPath('page.png') });

	await open(page, few, { path: `/parts/${HINGE}/edit` });
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		rowsIn(page)
			.getByRole('button', { name: `Download ${NAME}` })
			.click()
	]);
	expect(download.suggestedFilename()).toBe(NAME);
	expect(bill.buffer.equals(await readFile(await download.path()))).toBe(true);
	await page.screenshot({ path: info.outputPath('there.png') });
	await rowsIn(page)
		.getByRole('button', { name: `Remove ${NAME}` })
		.click();
	await page.screenshot({ path: info.outputPath('removed.png') });
});

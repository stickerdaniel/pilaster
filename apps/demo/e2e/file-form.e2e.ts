import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { dataSheet } from '../src/parts/data-sheet.ts';
import { firstFocus, holdTasks, open, set, tabTo, test, type Demo } from './demo.ts';
import { catchPickers } from './picker.ts';
import { drop, paste } from './transfer.ts';

const PDF = 'application/pdf';
const NAME = 'Rechnung März.pdf';
const MOST = 10_000_000;
const bill = { name: NAME, mimeType: PDF, buffer: Buffer.from(dataSheet) };
const partCalled = (wanted: string) => set.parts.find(({ name }) => name === wanted)?.id ?? '';
const HINGE = partCalled('Hinge');
const VALVE = partCalled('Radiator valve');
const EDIT = { path: `/parts/${HINGE}/edit` };

const recordOf = async ({ client }: Demo, id: string) =>
	(await Effect.runPromise(client.PartDetails({ id })))?.record;

const formIn = (page: Page) => page.getByRole('dialog', { name: 'Edit Hinge' });
const sheetIn = (page: Page) => page.getByRole('group', { name: 'Data sheet (optional)' });
const rowsIn = (page: Page) => sheetIn(page).getByRole('listitem');
const inSheet = (page: Page, name: string) =>
	sheetIn(page).getByRole('button', { name, exact: true });
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true });
const told = (page: Page) => page.getByRole('status').filter({ hasText: /upload/i });

const choose = async (page: Page, press: () => Promise<void>, file = bill) => {
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()]);
	await chooser.setFiles(file);
};

const isUpload = (request: Request) => request.method() === 'PUT';

const holdUploads = async (page: Page) => {
	const gate = Promise.withResolvers<void>();
	await page.route('**/api/files?*', async (route) => {
		if (isUpload(route.request())) await gate.promise;
		return route.continue();
	});
	return gate.resolve;
};

const uploadsOf = (page: Page) => {
	const states: string[] = [];
	page.on('request', (request) => void (isUpload(request) && states.push('sent')));
	page.on('requestfailed', (request) => void (isUpload(request) && states.push('ended')));
	return states;
};

const downloadBy = async (page: Page, button: Locator) => {
	const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
	const name = download.suggestedFilename().replaceAll('_', ' ');
	return { name, bytes: await readFile(await download.path()) };
};

const heightOf = async (target: Locator) => (await target.boundingBox())?.height;

const smallestIn = async (target: Locator) => {
	const heights = await target
		.getByRole('button')
		.filter({ visible: true })
		.evaluateAll((all) => all.map((button) => button.getBoundingClientRect().height));
	return Math.min(...heights);
};

test.beforeEach(({ page, browserName }) => catchPickers(page, browserName));

test('a person puts a file on a record and opens it under its name', async ({ page, few }) => {
	const { settled } = await open(page, few, EDIT);
	await settled();
	await firstFocus(page);
	const release = await holdUploads(page);
	await choose(page, () => inSheet(page, 'Choose file').click());
	await expect(rowsIn(page)).toContainText('0 %');
	const height = await heightOf(rowsIn(page));
	const below = await formIn(page).getByRole('checkbox', { name: 'Internal' }).boundingBox();
	await save(page).click();
	await expect(page.getByText('Saving will start after it.')).toBeVisible();
	release();
	await expect(formIn(page)).toBeHidden();
	expect((await recordOf(few, HINGE))?.dataSheet).toMatchObject({
		name: NAME,
		type: PDF,
		size: dataSheet.length
	});

	const main = page.getByRole('main');
	const whole = { name: NAME, bytes: bill.buffer };
	expect(
		await downloadBy(page, main.getByRole('button', { name: `Download ${NAME}` }))
	).toStrictEqual(whole);

	await open(page, few, EDIT);
	expect(await downloadBy(page, inSheet(page, `Download ${NAME}`))).toStrictEqual(whole);
	expect(await heightOf(rowsIn(page))).toBe(height);
	expect(await formIn(page).getByRole('checkbox', { name: 'Internal' }).boundingBox()).toEqual(
		below
	);
});

test('a person who chooses a file and saves at once keeps it', async ({ page, few }) => {
	const tasks = await holdTasks(page);
	const { settled } = await open(page, few, EDIT);
	await settled();
	await firstFocus(page);
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		inSheet(page, 'Choose file').click()
	]);
	await tasks.fromNow();
	await chooser.setFiles(bill);
	await save(page).click();
	await tasks.release();
	await expect(formIn(page)).toBeHidden();
	expect((await recordOf(few, HINGE))?.dataSheet?.name).toBe(NAME);
});

test('the first files of the demo open', async ({ page, few }) => {
	await open(page, few, { path: `/parts/${partCalled('Radiator valve')}` });
	const name = 'Radiator valve, data sheet.pdf';
	const button = page.getByRole('main').getByRole('button', { name: `Download ${name}` });
	expect(await downloadBy(page, button)).toStrictEqual({
		name: name,
		bytes: bill.buffer
	});
});

test('a download that fails says so, and the next one works', async ({
	page,
	few,
	browserName
}) => {
	let answer: { status: number; body: string } | undefined;
	await page.route('**/api/files?*', (route) =>
		answer ? route.fulfill(answer) : route.continue()
	);
	const cut = (areCut: boolean) => Effect.runPromise(few.cutFiles(areCut));
	const breaks = [
		...[
			{ status: 503, body: 'down' },
			{ status: 404, body: 'gone' }
		].map((given) => (isBroken: boolean) => void (answer = isBroken ? given : undefined)),
		...(browserName === 'webkit' ? [] : [cut])
	];
	await open(page, few, { path: `/parts/${VALVE}` });
	const main = page.getByRole('main');
	const button = main.getByRole('button', { name: /^Download Radiator valve/ });
	const alert = main.getByRole('alert').filter({ hasText: /./ });
	const photo = main.getByRole('button', { name: 'Open Radiator valve.jpg' }).locator('img');
	await expect(photo).toHaveJSProperty('naturalWidth', 320);
	for (const setBroken of breaks) {
		await setBroken(true);
		await button.click();
		await expect(alert).toHaveText('The file could not be opened. Try again.');
		await setBroken(false);
		await downloadBy(page, button);
		await expect(alert).toHaveCount(0);
	}
	await page.waitForTimeout(500);
	await expect(alert).toHaveCount(0);
});

test('a file that a person removes and brings back starts no download', async ({ page, few }) => {
	const gate = Promise.withResolvers<void>();
	const asks = '"tag":"PartFile"';
	await page.route('**/api/', async (route) => {
		if ((route.request().postData() ?? '').includes(asks)) await gate.promise;
		return route.continue();
	});
	const { settled } = await open(page, few, { path: `/parts/${VALVE}/edit` });
	await settled();
	let downloads = 0;
	page.on('download', () => void (downloads += 1));
	const press = (name: RegExp) => sheetIn(page).getByRole('button', { name }).click();
	const asked = page.waitForRequest((request) => (request.postData() ?? '').includes(asks));
	await press(/^Download/);
	await asked;
	await press(/^Remove/);
	gate.resolve();
	await press(/^Undo/);
	await expect(rowsIn(page)).toContainText('Radiator valve');
	await page.waitForTimeout(1500);
	expect(downloads).toBe(0);
	await downloadBy(page, sheetIn(page).getByRole('button', { name: /^Download/ }));
});

test('a person drops and pastes a file, and a save whose answer got lost keeps it', async ({
	page,
	few
}) => {
	const states = uploadsOf(page);
	const { settled } = await open(page, few, EDIT);
	await settled();
	await drop(page, sheetIn(page), [{ name: 'plan.png' }]);
	await expect(rowsIn(page).getByRole('alert')).toHaveText('plan.png: It is no PDF.');
	await drop(page, sheetIn(page), [{ name: 'huge.pdf', type: PDF, size: MOST + 1 }]);
	await expect(rowsIn(page).getByRole('alert')).toHaveText(
		'huge.pdf: It has 10,000,001 bytes, the limit is 10,000,000 bytes.'
	);
	expect(states).toEqual([]);

	await drop(page, sheetIn(page), [{ name: 'first.pdf', type: PDF, size: MOST }]);
	await expect(told(page)).toHaveText('first.pdf is uploaded.');
	await inSheet(page, 'Replace first.pdf').focus();
	expect(await paste(page, [{ name: NAME, type: PDF }])).toBe(true);
	await expect(told(page)).toHaveText(`${NAME} is uploaded.`);
	await expect(rowsIn(page)).toHaveCount(1);

	await Effect.runPromise(few.dropReplyTo('UpdatePart'));
	await save(page).click();
	await expect(formIn(page)).toBeHidden();
	expect(await recordOf(few, HINGE)).toMatchObject({ dataSheet: { name: NAME, size: 1000 } });
	expect(states).toEqual(['sent', 'sent']);
});

test('an upload that stops leaves nothing in the storage, and another try arrives', async ({
	page,
	few
}) => {
	const size = 2_000_000;
	const { settled } = await open(page, few, EDIT);
	await settled();
	await Effect.runPromise(few.stopUploadAt(size / 2));
	await drop(page, sheetIn(page), [{ name: NAME, type: PDF, size }]);
	await expect(rowsIn(page).getByRole('alert')).toHaveText(`${NAME}: The connection was lost.`);
	await Effect.runPromise(few.stopUploadAt(Infinity));
	await save(page).click();
	await expect(formIn(page).getByText('Try this file again, or remove it.')).toBeVisible();
	await inSheet(page, `Try again: ${NAME}`).click();
	await expect(told(page)).toHaveText(`${NAME} is uploaded.`);
	await save(page).click();
	await expect(formIn(page)).toBeHidden();
	const { key = '' } = (await recordOf(few, HINGE))?.dataSheet ?? {};
	const announced = few.traffic
		.filter(({ asked }) => asked.includes('"tag":"RequestPartFile"'))
		.flatMap(({ answered }) => /"key":"([^"]+)"/.exec(answered)?.[1] ?? []);
	expect(announced).toEqual([expect.not.stringMatching(key), key]);
	const kept = announced.map((key) => Effect.runPromise(few.stored(key)));
	expect(await Promise.all(kept)).toEqual([null, { type: PDF, size }]);
});

test('a person who leaves the form during an upload is asked, and the request ends', async ({
	page,
	few
}) => {
	const states = uploadsOf(page);
	const { settled } = await open(page, few, EDIT);
	await settled();
	await holdUploads(page);
	await choose(page, () => inSheet(page, 'Choose file').click());
	await expect.poll(() => states).toEqual(['sent']);
	await formIn(page).getByRole('button', { name: 'Cancel', exact: true }).click();
	const question = page.getByRole('alertdialog');
	await question.getByRole('button', { name: 'Keep editing' }).click();
	await expect(rowsIn(page)).toContainText(NAME);
	expect(states).toEqual(['sent']);
	await formIn(page).getByRole('button', { name: 'Cancel', exact: true }).click();
	await question.getByRole('button', { name: 'Discard' }).click();
	await expect(formIn(page)).toBeHidden();
	await expect.poll(() => states).toEqual(['sent', 'ended']);
	expect((await recordOf(few, HINGE))?.dataSheet).toBeNull();
});

test('the keyboard alone chooses, replaces, removes and saves, and each step is told', async ({
	page,
	few
}) => {
	const { settled } = await open(page, few, EDIT);
	await settled();
	const button = inSheet(page, 'Choose file');
	await expect(button).toHaveAccessibleDescription('PDF, up to 10 MB. Drop or paste it here.');
	await tabTo(button);
	const release = await holdUploads(page);
	await choose(page, () => page.keyboard.press('Enter'));
	await expect(told(page)).toHaveText(`Uploading ${NAME}.`);
	await expect(inSheet(page, `Cancel ${NAME}`)).toBeFocused();
	release();
	await expect(told(page)).toHaveText(`${NAME} is uploaded.`);
	const remove = inSheet(page, `Remove ${NAME}`);
	await expect(remove).toBeFocused();
	await page.keyboard.press('Enter');
	const undo = inSheet(page, `Undo: ${NAME}`);
	await expect(undo).toBeFocused();
	await page.keyboard.press('Space');
	await expect(remove).toBeFocused();
	await tabTo(inSheet(page, `Replace ${NAME}`));
	await choose(page, () => page.keyboard.press('Space'), { ...bill, name: 'second.pdf' });
	await expect(told(page)).toHaveText('second.pdf is uploaded.');
	await expect(inSheet(page, 'Remove second.pdf')).toBeFocused();
	await tabTo(save(page));
	await page.keyboard.press('Enter');
	await expect(formIn(page)).toBeHidden();
	expect((await recordOf(few, HINGE))?.dataSheet?.name).toBe('second.pdf');
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a finger finds each button, and the row keeps its height', async ({ page, few }) => {
		const { settled } = await open(page, few, EDIT);
		await settled();
		expect(await smallestIn(sheetIn(page))).toBeGreaterThanOrEqual(40);
		const release = await holdUploads(page);
		await choose(page, () => inSheet(page, 'Choose file').tap());
		await expect(rowsIn(page)).toContainText('0 %');
		expect(await smallestIn(sheetIn(page))).toBeGreaterThanOrEqual(40);
		const height = await heightOf(rowsIn(page));
		release();
		await expect(told(page)).toHaveText(`${NAME} is uploaded.`);
		expect(await heightOf(rowsIn(page))).toBe(height);
		expect(await smallestIn(sheetIn(page))).toBeGreaterThanOrEqual(40);
		await save(page).tap();
		await expect(formIn(page)).toBeHidden();
		const opens = page.getByRole('main').getByRole('button', { name: `Download ${NAME}` });
		expect(await heightOf(opens)).toBeGreaterThanOrEqual(40);
	});
});

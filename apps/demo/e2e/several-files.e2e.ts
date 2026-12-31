import { expect, type Page, type Request } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { firstFocus, holdTasks, open, set, tabTo, test, type Demo } from './demo.ts';
import { catchPickers } from './picker.ts';
import { drag, drop } from './transfer.ts';

const partCalled = (wanted: string) => set.parts.find(({ name }) => name === wanted)?.id ?? '';
const CLOSER = partCalled('Door closer');
const HINGE = partCalled('Hinge');
const EDIT = { path: `/parts/${CLOSER}/edit` };
const COLORS = ['crimson', 'teal', 'gold', 'navy'];

const gallery = (page: Page) => page.getByRole('group', { name: 'Pictures', exact: true }).last();
const rows = (page: Page) => gallery(page).locator('[data-part]');
const row = (page: Page, number: number) =>
	page.getByRole('group', { name: `Picture ${number}`, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menuOf = (page: Page, number: number) => button(page, `Actions for picture ${number}`);
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const namesIn = async (page: Page) => {
	const texts = await rows(page).allTextContents();
	return texts.map((text) => /(?:Door closer, )?[\w-]+\.(?:jpg|png)/.exec(text)?.[0]);
};
const expectNames = (page: Page, names: readonly string[]) =>
	expect.poll(() => namesIn(page)).toEqual(names);
const viewsOf = async ({ client }: Demo, id: string) => {
	const found = await Effect.runPromise(client.PartDetails({ id }));
	return found?.record.pictures?.map(({ photo, description }) => [photo?.name, description]);
};
const save = async (page: Page) => {
	await button(page, 'Save').click();
	await expect(button(page, 'Save')).toBeHidden();
};

const samples = (count: number) =>
	Array.from({ length: count }, (_, at) => ({
		name: `view-${count - at}.png`,
		picture: COLORS[at % COLORS.length] ?? ''
	}));

const pixelOf = async (page: Page) => {
	const pixel = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 600;
		canvas.height = 400;
		return canvas.toDataURL('image/png').split(',')[1] ?? '';
	});
	return Buffer.from(pixel, 'base64');
};

const replaceFirst = async (page: Page, name: string, mimeType = 'image/png') => {
	const buffer = await pixelOf(page);
	await menuOf(page, 1).click();
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		item(page, 'Replace').click()
	]);
	expect(chooser.isMultiple()).toBe(false);
	await chooser.setFiles({ name, mimeType, buffer });
};

const isUpload = (request: Request) => request.method() === 'PUT';

test.beforeEach(({ page, browserName }) => catchPickers(page, browserName));

test('twelve pictures upload three at a time and keep their order', async ({ page, few }) => {
	const running = new Set<Request>();
	let most = 0;
	page.on('request', (request) => {
		if (isUpload(request)) most = Math.max(most, running.add(request).size);
	});
	page.on('response', (response) => running.delete(response.request()));
	await page.route('**/api/files?*', async (route) => {
		await new Promise((done) => setTimeout(done, 100));
		await route.continue();
	});
	const { settled } = await open(page, few, { path: `/parts/${HINGE}/edit` });
	await settled();
	const views = samples(12);
	await drop(page, gallery(page), views);
	await expect(gallery(page).getByRole('progressbar')).not.toHaveCount(0);
	await expectNames(
		page,
		views.map(({ name }) => name)
	);
	await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused();
	await row(page, 1).getByRole('textbox').fill('The hinge from above');
	await expect(gallery(page).getByRole('progressbar')).toHaveCount(0, { timeout: 20_000 });
	await expect(page.getByText('12 of 12')).toBeVisible();
	expect(most).toBe(3);
	await save(page);
	expect(await viewsOf(few, HINGE)).toEqual(
		views.map(({ name }, at) => [name, at === 0 ? 'The hinge from above' : ''])
	);
});

test('a person who drops several pictures and saves at once keeps them all', async ({
	page,
	few
}) => {
	const tasks = await holdTasks(page);
	const { settled } = await open(page, few, { path: `/parts/${HINGE}/edit` });
	await settled();
	await firstFocus(page);
	await tasks.fromNow();
	const views = samples(4);
	await drop(page, gallery(page), views);
	await button(page, 'Save').click();
	await tasks.release();
	await expect(button(page, 'Save')).toBeHidden();
	expect(await viewsOf(few, HINGE)).toEqual(views.map(({ name }) => [name, '']));
});

test('each field that takes the dragged file lights up, and a picture of the form does not', async ({
	page,
	few
}) => {
	const { settled } = await open(page, few, EDIT);
	await settled();
	const heading = page.getByRole('heading', { name: 'Edit Door closer' });
	await drag(page, heading, [{ name: 'view.png' }], 'dragenter', 'dragover');
	const field = (name: string) => page.locator('[data-slot=file-drop]').and(page.getByLabel(name));
	await expect(field('Photo')).toHaveAttribute('data-drag', 'takes');
	await expect(field('Pictures')).toHaveAttribute('data-drag', 'takes');
	await expect(field('Data sheet')).toHaveAttribute('data-drag', 'refuses');
	await drag(page, heading, [], 'dragend');
	await expect(field('Pictures')).not.toHaveAttribute('data-drag');
	const isStopped = await row(page, 1)
		.locator('img')
		.evaluate((picture) => {
			const event = new DragEvent('dragstart', { bubbles: true, cancelable: true });
			return !picture.dispatchEvent(event);
		});
	expect(isStopped).toBe(true);
});

test('a person sorts, describes, removes and restores pictures with the keys alone', async ({
	page,
	few
}) => {
	const { settled } = await open(page, few, EDIT);
	await settled();
	await tabTo(row(page, 4).getByRole('textbox', { name: 'Description' }));
	await page.keyboard.type('The box');
	await page.keyboard.press('Tab');
	await expect(menuOf(page, 4)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(item(page, 'Open in full size')).toBeFocused();
	for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowDown');
	await expect(item(page, 'Make it first')).toBeFocused();
	await page.keyboard.press('Enter');
	await expectNames(
		page,
		['box', 'front', 'arm', 'door'].map((name) => `Door closer, ${name}.jpg`)
	);
	await expect(menuOf(page, 1)).toBeFocused();
	await page.keyboard.press('Enter');
	await page.keyboard.press('End');
	await expect(item(page, 'Remove')).toBeFocused();
	await page.keyboard.press('Enter');
	const undo = button(page, 'Undo: Door closer, box.jpg');
	await expect(undo).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(menuOf(page, 1)).toBeFocused();
	await button(page, 'Move picture 1').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await save(page);
	expect(await viewsOf(few, CLOSER)).toEqual([
		['Door closer, front.jpg', 'The door closer from the front'],
		['Door closer, box.jpg', 'The box'],
		['Door closer, arm.jpg', 'The arm, folded out'],
		['Door closer, door.jpg', 'The door closer at the top of a door']
	]);
});

test('the first choice with the keys leads to the first new picture', async ({ page, few }) => {
	const { settled } = await open(page, few, { path: `/parts/${HINGE}/edit` });
	await settled();
	const buffer = await pixelOf(page);
	await tabTo(gallery(page).getByRole('button', { name: 'Choose pictures' }));
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.keyboard.press('Enter')
	]);
	await chooser.setFiles(
		['one.png', 'two.png'].map((name) => ({ name, mimeType: 'image/png', buffer }))
	);
	await expect(row(page, 1)).toBeFocused();
	await expect(gallery(page).getByRole('progressbar')).toHaveCount(0);
	await expect(row(page, 1)).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(button(page, 'Move picture 1')).toBeFocused();
});

test('a person replaces a picture, and "Cancel" brings the old one back', async ({ page, few }) => {
	const { settled } = await open(page, few, EDIT);
	await settled();
	const gate = Promise.withResolvers<void>();
	await page.route('**/api/files?*', async (route) => {
		if (route.request().method() === 'PUT') await gate.promise;
		await route.continue();
	});
	await replaceFirst(page, 'plan.pdf', 'application/pdf');
	await expect(row(page, 1).getByRole('alert')).toContainText('plan.pdf: It is no');
	await replaceFirst(page, 'new.png');
	await expect(row(page, 1)).toContainText('new.png');
	await expect(row(page, 1).getByRole('alert')).toHaveCount(0);
	await button(page, 'Cancel new.png').click();
	await expect(row(page, 1)).toContainText('Door closer, front.jpg');
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	await expect(menuOf(page, 1)).toBeFocused();
	gate.resolve();
	await replaceFirst(page, 'new.png');
	await expect(row(page, 1)).toContainText('new.png');
	await expect(gallery(page).getByRole('progressbar')).toHaveCount(0);
	await save(page);
	expect(await viewsOf(few, CLOSER)).toContainEqual(['new.png', 'The door closer from the front']);
});

test('two people who change the same picture choose by the names of both', async ({
	page,
	few,
	browserName
}) => {
	const other = await page.context().newPage();
	await catchPickers(other, browserName);
	const change = async (each: Page, name: string, description: string) => {
		const { settled } = await open(each, few, EDIT);
		await settled();
		await replaceFirst(each, name);
		await expect(row(each, 1)).toContainText(name);
		await row(each, 2).getByRole('textbox').fill(description);
		await expect(gallery(each).getByRole('progressbar')).toHaveCount(0);
	};
	await change(page, 'mine.png', 'My arm');
	await change(other, 'theirs.png', 'Their arm');
	await save(other);
	await button(page, 'Save').click();
	await expect(button(page, 'Use theirs.png for picture 1')).toBeVisible();
	await button(page, 'Keep mine.png for picture 1').click();
	await expect(button(page, 'Keep My arm for description')).toBeVisible();
	await button(page, 'Use Their arm for description').click();
	await expect(row(page, 2).getByRole('textbox')).toBeFocused();
	await save(page);
	expect((await viewsOf(few, CLOSER))?.slice(0, 2)).toEqual([
		['mine.png', 'The door closer from the front'],
		['Door closer, arm.jpg', 'Their arm']
	]);
});

test('the menu says that the full size did not arrive, and opens it the next time', async ({
	page,
	few
}) => {
	const { settled } = await open(page, few, EDIT);
	await settled();
	const openInFull = async (number: number) => {
		await menuOf(page, number).click();
		await item(page, 'Open in full size').click();
	};
	await page.route('**/assets/picture-view-*.js', (route) => route.abort());
	await openInFull(1);
	const alert = page.getByRole('alert');
	await expect(alert).toHaveText('The picture did not arrive. Load it again');
	await page.unroute('**/assets/picture-view-*.js');
	await openInFull(1);
	await expect(page.getByRole('dialog', { name: 'Door closer, front.jpg' })).toBeVisible();
	await expect(alert).toBeHidden();
	await page.keyboard.press('Escape');
	await expect(menuOf(page, 1)).toBeFocused();
});

test('the first picture stands in the list beside the number', async ({ page, few }) => {
	await open(page, few, { path: '/parts' });
	const cell = page
		.getByRole('row')
		.filter({ hasText: 'Door closer' })
		.getByRole('cell')
		.filter({ hasText: '4 pictures' });
	await expect(cell.getByRole('button', { name: 'Open Door closer, front.jpg' })).toBeVisible();
	await expect(cell.locator('img')).toHaveCount(1);
	const { settled } = await open(page, few, EDIT);
	await settled();
	await menuOf(page, 3).click();
	await item(page, 'Make it first').click();
	await save(page);
	await open(page, few, { path: '/parts' });
	await expect(cell.getByRole('button', { name: 'Open Door closer, door.jpg' })).toBeVisible();
});

test('a form without such a part leaves the code of the gallery out', async ({ page, few }) => {
	const scripts: string[] = [];
	page.on('request', (request) => scripts.push(request.url()));
	const { settled } = await open(page, few, { path: '/checklists/1/edit' });
	await settled();
	expect(scripts.filter((url) => url.includes('file-lines'))).toEqual([]);
	const { settled: again } = await open(page, few, EDIT);
	await again();
	expect(scripts.filter((url) => url.includes('file-lines'))).not.toEqual([]);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('the page of a part keeps each word and each ending of a file name whole', async ({
		page,
		start
	}) => {
		const parts = set.parts.map((part) => ({
			...part,
			pictures: part.pictures.map((view) => ({
				...view,
				photo: view.photo && {
					...view.photo,
					name: view.photo.name.replace('arm.jpg', 'installation.jpg')
				}
			}))
		}));
		await open(page, await start({ ...set, bookings: set.bookings.slice(0, 1), parts }), {
			path: `/parts/${CLOSER}`
		});
		const table = page.getByRole('region', { name: 'Pictures' });
		const linesOf = (name: string, word: string) =>
			table.getByText(name, { exact: true }).evaluate((line, word) => {
				const letters = [...line.childNodes].flatMap((node) => {
					const text = node.firstChild ?? node;
					return Array.from(text.textContent ?? '', (_, at) => ({ text, at }));
				});
				const start = (line.textContent ?? '').lastIndexOf(word);
				const tops = letters.slice(start, start + word.length).map(({ text, at }) => {
					const range = document.createRange();
					range.setStart(text, at);
					range.setEnd(text, at + 1);
					return Math.round(range.getBoundingClientRect().top);
				});
				return new Set(tops).size;
			}, word);
		await expect(table).toBeVisible();
		expect(await linesOf('Door closer, front.jpg', 'front.jpg')).toBe(1);
		expect(await linesOf('Door closer, installation.jpg', '.jpg')).toBe(1);
		expect(await table.evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)).toBe(
			0
		);
	});

	test('the rows fit the screen, and each button has room for a finger', async ({ page, few }) => {
		const { settled } = await open(page, few, EDIT);
		await settled();
		await menuOf(page, 1).tap();
		await item(page, 'Remove').tap();
		const buttons = gallery(page).getByRole('button').filter({ visible: true });
		const boxes = await buttons.evaluateAll((all) =>
			all.map((each) => {
				const { height, right } = each.getBoundingClientRect();
				return { height, right };
			})
		);
		expect(Math.min(...boxes.map(({ height }) => height))).toBeGreaterThanOrEqual(40);
		expect(Math.max(...boxes.map(({ right }) => right))).toBeLessThanOrEqual(390);
		await expect(gallery(page).getByRole('button', { name: 'Take photo' })).toBeVisible();
		const width = await page.evaluate(() => document.documentElement.scrollWidth);
		expect(width).toBe(390);
	});
});

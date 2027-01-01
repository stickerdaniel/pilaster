import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { holdBack, open, set, test, type Demo } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const [target] = set.repairs.filter(({ archived }) => !archived) as [(typeof set.repairs)[number]];
const PAGE = `/repairs/${target.id}`;
const [, OTHER] = set.persons.filter(({ role }) => role === 'office');

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
const message = (page: Page) => page.locator('[data-slot=toast]:not([data-ending-style])');
const stored = (demo: Demo) =>
	Effect.runPromise(
		Effect.map(demo.client.RepairDetails({ id: target.id }), (found) => ({
			title: found?.record.title,
			entries: found?.history.length ?? 0
		}))
	);
const changeByOther = (demo: Demo, title: string) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const found = yield* demo.client.RepairDetails({ id: target.id });
				const client = yield* demo.clientOf(OTHER?.id ?? '');
				const { commits } = yield* client.UpdateRepair({
					id: target.id,
					revision: found?.record.revision ?? 0,
					changes: { title }
				});
				yield* demo.client.RepairDetails({ id: target.id }, { atLeast: commits });
			})
		)
	);

const save = async (page: Page, title: string) => {
	const edit = button(page, 'Edit');
	if (await edit.isVisible()) await edit.click();
	else {
		await button(page, 'More actions').click();
		await page.getByRole('menuitem', { name: 'Edit' }).click();
	}
	await page.getByLabel('Title').fill(title);
	await button(page, 'Save').click();
	await expect(message(page)).toContainText(`${title} saved`);
};

test('the keys take a save back outside of a field, and a field keeps them', async ({
	page,
	start
}) => {
	const loaded: string[] = [];
	page.on('request', (request) => loaded.push(new URL(request.url()).pathname));
	const undoCode = () => loaded.filter((path) => /\/undo-[^/]+\.js$/.test(path));
	const demo = await start(few);
	const { settled } = await open(page, demo, { path: PAGE });
	await settled();
	expect(undoCode()).toEqual([]);
	const before = await stored(demo);
	await save(page, 'Wrong title');
	await expect(undo(page)).toBeVisible();
	expect(undoCode()).toHaveLength(1);

	await page.getByRole('link', { name: 'Repairs' }).last().click();
	const search = page.getByRole('searchbox', { name: 'Search active repairs' });
	await search.fill('lamp');
	await search.press('ControlOrMeta+z');
	await expect(search).not.toHaveValue('lamp');
	await expect(undo(page)).toBeVisible();
	expect(await stored(demo)).toEqual({ title: 'Wrong title', entries: before.entries + 1 });

	await page.getByRole('heading', { level: 1 }).click();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(message(page)).toContainText(`Title is ${target.title} again`);
	await expect(undo(page)).toHaveCount(0);
	expect(await stored(demo)).toEqual({ title: target.title, entries: before.entries + 2 });
});

for (const [role, name] of [
	['button', 'Bold'],
	['checkbox', 'Internal']
] as const)
	test(`an open form keeps the keys at "${name}", and the button takes the save back`, async ({
		page,
		start
	}) => {
		const demo = await start(few);
		const { settled } = await open(page, demo, { path: PAGE });
		await settled();
		const before = await stored(demo);
		await save(page, 'Wrong title');
		await button(page, 'Edit').click();
		await page.getByRole(role, { name, exact: true }).focus();
		await page.keyboard.press('ControlOrMeta+z');
		await undo(page).click();
		await expect(message(page)).toContainText(`Title is ${target.title} again`);
		expect(await stored(demo)).toEqual({ title: target.title, entries: before.entries + 2 });
	});

test('the message shows no key while a form is open', async ({ page, start }) => {
	await open(page, await start(few), { path: PAGE });
	await button(page, 'Edit').waitFor();
	await save(page, 'Wrong title');
	const key = message(page).getByText('Ctrl Z');
	await expect(key).toBeVisible();
	await expect(undo(page)).toHaveAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
	await button(page, 'Edit').click();
	await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeFocused();
	await expect(undo(page)).toBeVisible();
	await expect(key).toHaveCount(0);
	await expect(undo(page)).not.toHaveAttribute('aria-keyshortcuts');
	await button(page, 'Cancel').click();
	await expect(key).toBeVisible();
	await expect(undo(page)).toHaveAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
});

test('two quick clicks send one command, and the page has the former value', async ({
	page,
	start
}) => {
	const demo = await start(few);
	const { settled } = await open(page, demo, { path: PAGE });
	await settled();
	const before = await stored(demo);
	await save(page, 'Wrong title');
	const { held, release } = await holdBack(page, 'UpdateRepair');
	await undo(page).dblclick();
	await expect.poll(() => held.length).toBe(1);
	release();
	await expect(message(page)).toContainText(`Title is ${target.title} again`);
	await expect(page.getByRole('heading', { level: 1, name: target.title })).toBeVisible();
	expect(held).toHaveLength(1);
	expect((await stored(demo)).entries).toBe(before.entries + 2);
});

for (const [width, height] of [
	[1440, 900],
	[390, 844]
] as const)
	test(`a refused undo stays on another page, and Open leads to the record at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		const demo = await start(few);
		const { settled } = await open(page, demo, { path: PAGE });
		await settled();
		await save(page, 'Wrong title');
		await page.getByRole('link', { name: 'Repairs' }).last().click();
		await expect(page).toHaveURL(/\/repairs$/);
		await changeByOther(demo, 'Newer title');
		await undo(page).click();
		await expect(message(page)).toContainText('Title stays Newer title');
		await expect(message(page)).toContainText(`${OTHER?.name} changed it meanwhile.`);
		await expect(message(page)).toBeInViewport({ ratio: 1 });
		await expect(button(page, 'Close')).toBeVisible();
		await button(page, 'Open').click();
		await expect(page.getByRole('heading', { level: 1, name: 'Newer title' })).toBeVisible();
		await expect(message(page)).toHaveCount(0);
		expect((await stored(demo)).title).toBe('Newer title');
	});

const typeInList = async (page: Page) => {
	const cell = page.locator('tbody tr').first().locator('[data-cell="cost"]');
	await expect(cell).toBeVisible();
	const before = (await cell.textContent()) ?? '';
	await cell.focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('4321');
	await page.keyboard.press('Enter');
	await expect(cell).toContainText('4,321');
	await page.keyboard.press('Escape');
	return { cell, before };
};

test('a value typed in the list goes back in its cell', async ({ page, start }) => {
	const demo = await start(few);
	await open(page, demo, { path: '/repairs' });
	const { cell, before } = await typeInList(page);
	await undo(page).click();
	await expect(cell).toHaveText(before);
	await expect(message(page)).toContainText(/again|former value is back/);
});

test.describe('in the cell that opens after a save', () => {
	const openNext = async (page: Page, demo: Demo) => {
		await open(page, demo, { path: '/repairs' });
		const [cell, next] = [0, 1].map((row) =>
			page.locator('tbody tr').nth(row).locator('[data-cell="cost"]')
		) as [Locator, Locator];
		const before = (await cell.textContent()) ?? '';
		await cell.focus();
		await page.keyboard.press('Enter');
		await page.keyboard.type('4321');
		await page.keyboard.press('Enter');
		await expect(cell).toContainText('4,321');
		await expect(message(page).getByText('Ctrl Z')).toBeVisible();
		const input = next.getByRole('spinbutton');
		await expect(input).toBeFocused();
		return { cell, before, input, stored: await input.inputValue() };
	};

	for (const keys of ['Control+z', 'Meta+z'])
		test(`${keys} takes the save back before the person types`, async ({ page, start }) => {
			const { cell, before, input, stored } = await openNext(page, await start(few));
			await page.keyboard.press(keys);
			await expect(cell).toHaveText(before);
			await expect(message(page)).toContainText(/again|former value is back/);
			await expect(input).toBeFocused();
			await expect(input).toHaveValue(stored);
			await page.keyboard.type('7');
			await expect(input).toHaveValue('7');
		});

	test('the keys belong to the input once the person types', async ({ page, start }) => {
		const { cell, input } = await openNext(page, await start(few));
		await expect(undo(page)).toHaveAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
		await page.keyboard.type('7');
		await expect(message(page).getByText('Ctrl Z')).toBeHidden();
		await expect(undo(page)).not.toHaveAttribute('aria-keyshortcuts');
		await page.keyboard.press('ControlOrMeta+z');
		await expect(input).not.toHaveValue('7');
		await page.keyboard.press('ControlOrMeta+z');
		await expect(input).toBeFocused();
		await expect(undo(page)).toBeVisible();
		await expect(cell).toContainText('4,321');
		await page.keyboard.press('Escape');
		await expect(message(page).getByText('Ctrl Z')).toBeVisible();
		await expect(undo(page)).toHaveAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
		await page.keyboard.press('Enter');
		await expect(input).toBeFocused();
		await page.keyboard.type('7');
		await expect(message(page).getByText('Ctrl Z')).toBeHidden();
		await expect(undo(page)).not.toHaveAttribute('aria-keyshortcuts');
	});

	test('the keys belong to a search in the cell', async ({ page, start }) => {
		const { cell } = await openNext(page, await start(few));
		await page.keyboard.press('Escape');
		await page.locator('tbody tr').nth(1).locator('[data-cell="roomId"]').focus();
		await page.keyboard.press('Enter');
		const search = page.getByLabel('Search room');
		await expect(search).toBeFocused();
		await page.keyboard.type('a');
		await page.keyboard.press('ControlOrMeta+z');
		await expect(search).not.toHaveValue('a');
		await expect(undo(page)).toBeVisible();
		await expect(cell).toContainText('4,321');
	});
});

const holdSlide = (page: Page) =>
	page.addStyleTag({ content: '[data-slot=toast] { transition-duration: 3600s !important; }' });
const slides = (page: Page) =>
	expect
		.poll(() => message(page).evaluate((toast) => toast.getAnimations().length))
		.toBeGreaterThan(0);
const endSlide = (page: Page) =>
	message(page).evaluate((toast) => {
		for (const slide of toast.getAnimations()) slide.finish();
	});
const placeOf = async (page: Page) => {
	const box = await undo(page).boundingBox();
	if (!box) throw new Error('The message shows no Undo');
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height };
};

test('Undo counts when the message slides away under the press', async ({ page, start }) => {
	const demo = await start(few);
	await open(page, demo, { path: '/repairs' });
	await holdSlide(page);
	const { cell, before } = await typeInList(page);
	await slides(page);
	const pressed = await placeOf(page);
	await page.mouse.move(pressed.x, pressed.y);
	await page.mouse.down();
	await endSlide(page);
	expect(pressed.y - (await placeOf(page)).y).toBeGreaterThan(pressed.height);
	await page.mouse.up();
	await expect(cell).toHaveText(before);
});

test('a press that leaves Undo before the release changes nothing', async ({ page, start }) => {
	const demo = await start(few);
	await open(page, demo, { path: '/repairs' });
	await holdSlide(page);
	const { cell } = await typeInList(page);
	await slides(page);
	await endSlide(page);
	const { x, y } = await placeOf(page);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x - 120, y);
	await page.mouse.up();
	await cell.hover();
	await expect(message(page)).toHaveCount(0);
	await expect(cell).toContainText('4,321');
});

test('a tab that closes after the save sends nothing else, and the change stays', async ({
	page,
	start
}) => {
	const demo = await start(few);
	const { settled } = await open(page, demo, { path: PAGE });
	await settled();
	const before = await stored(demo);
	await save(page, 'Meant title');
	await page.close();
	expect(await stored(demo)).toEqual({ title: 'Meant title', entries: before.entries + 1 });
});

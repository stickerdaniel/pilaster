import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';
import { fingerOn } from './finger.ts';

const FIVE = ['Song 1', 'Song 2', 'Song 3', 'Song 4', 'Song 5'];
const RECEPTION = '10';

const openAt = (page: Page, path = '/songs', person?: string) =>
	openBoard(page, path, 'e2e/ranks.html', person);

const songs = (page: Page) =>
	page
		.locator('tbody tr')
		.evaluateAll((rows) => rows.map((row) => row.querySelector('a')?.textContent ?? ''));
const handle = (page: Page, name: string) =>
	page.getByRole('button', { name: `Move ${name}`, exact: true });
const said = (page: Page) => page.locator('[data-slot=sortable-list-status]');
const notice = (page: Page, text: string) =>
	page.getByRole('status').filter({ hasText: text, visible: true });
const menu = (page: Page, name: string) =>
	page.getByRole('button', { name: `Actions for ${name}` });
const ownOrder = (page: Page) => page.getByRole('button', { name: 'Own order' });

const stands = (page: Page, order: readonly string[]) =>
	expect.poll(() => songs(page)).toEqual(order);

const middleOf = async (page: Page, name: string) => {
	const box = await handle(page, name).boundingBox();
	if (!box) throw new Error(`${name} has no handle`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const dragTo = async (page: Page, name: string, other: string, past: number) => {
	for (const each of [other, name]) await handle(page, each).hover();
	const to = await middleOf(page, other);
	await page.mouse.down();
	await page.mouse.move(to.x, to.y + past, { steps: 8 });
	await expect(page.locator('tr[data-dragging]')).toHaveCount(1);
	await page.mouse.up();
};

const openFive = async (page: Page, person?: string) => {
	await openAt(page, '/songs', person);
	await stands(page, FIVE);
};

test('a person drags a row to its place, and it stands there after the list was read again', async ({
	page
}) => {
	await openFive(page);
	await dragTo(page, 'Song 4', 'Song 2', -4);
	const moved = ['Song 1', 'Song 4', 'Song 2', 'Song 3', 'Song 5'];
	await stands(page, moved);
	await page.getByRole('button', { name: 'Name' }).click();
	await stands(page, FIVE);
	await expect(handle(page, 'Song 1')).toHaveCount(0);
	await ownOrder(page).click();
	await stands(page, moved);
});

test('a row that a person holds over the gap goes there once the others stand still', async ({
	page
}) => {
	await openFive(page);
	const [from, to] = [await middleOf(page, 'Song 4'), await middleOf(page, 'Song 2')];
	await handle(page, 'Song 4').hover();
	await page.mouse.down();
	await page.mouse.move(to.x, to.y - 4, { steps: 8 });
	const row = (from.y - to.y) / 2;
	await expect.poll(async () => Math.round((await middleOf(page, 'Song 2')).y - to.y)).toBe(row);
	await page.mouse.move(to.x, to.y - 5);
	await page.mouse.up();
	await stands(page, ['Song 1', 'Song 4', 'Song 2', 'Song 3', 'Song 5']);
});

test('the cells of a row on its way stay under their heads', async ({ page }) => {
	await openFive(page);
	const lefts = () =>
		page
			.locator('tbody tr', { has: handle(page, 'Song 2') })
			.locator('td')
			.evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().left)));
	const before = await lefts();
	const { x, y } = await middleOf(page, 'Song 2');
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x, y + 70, { steps: 6 });
	await expect(page.locator('tr[data-dragging]')).toHaveCount(1);
	expect(await lefts()).toEqual(before);
	expect(Math.abs((await middleOf(page, 'Song 2')).y - y - 70)).toBeLessThanOrEqual(2);
	await page.keyboard.press('Escape');
	await page.mouse.up();
	await stands(page, FIVE);
});

test('the keys alone move a row, tell each step and keep the focus on it', async ({ page }) => {
	await openFive(page);
	await handle(page, 'Song 2').focus();
	await page.keyboard.press('Enter');
	await expect(said(page)).toHaveText(
		'Song 2 lifted from number 2 of 5. The arrows move it, Enter places it, Escape puts it back.'
	);
	await page.keyboard.press('ArrowDown');
	await expect(said(page)).toHaveText('Song 2 will go to number 3 of 5.');
	await page.keyboard.press('End');
	await expect(said(page)).toHaveText('Song 2 will go to number 5 of 5.');
	await page.keyboard.press('Escape');
	await expect(said(page)).toHaveText('Song 2 is back at number 2 of 5.');
	await stands(page, FIVE);
	await page.keyboard.press('Enter');
	await page.keyboard.press('Home');
	await page.keyboard.press('Enter');
	await expect(said(page)).toHaveText('Song 2 is now number 1 of 5.');
	await stands(page, ['Song 2', 'Song 1', 'Song 3', 'Song 4', 'Song 5']);
	await expect(handle(page, 'Song 2')).toBeFocused();
});

test('the focus stays on a row whose neighbour leaves before the answer comes', async ({
	page
}) => {
	await page.clock.install();
	await openAt(page, '/played?songs=8');
	await stands(page, ['Song 2', 'Song 4', 'Song 6', 'Song 8']);
	await page.clock.runFor(10_000);
	await page.evaluate(() => window.ranks.hold());
	await handle(page, 'Song 6').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.press('Home');
	await page.keyboard.press('Enter');
	await stands(page, ['Song 6', 'Song 2', 'Song 4', 'Song 8']);
	await page.evaluate(() => window.ranks.archive('s2'));
	await page.clock.runFor(6_000);
	const left = ['Song 4', 'Song 6', 'Song 8'];
	await stands(page, left);
	await expect(handle(page, 'Song 6')).toBeFocused();
	await page.evaluate(() => window.ranks.release());
	await expect(notice(page, 'The list has changed.')).toBeVisible();
	await stands(page, left);
	await expect(handle(page, 'Song 6')).toBeFocused();
});

test('the next move waits for the answer to the last one', async ({ page }) => {
	await openFive(page);
	await page.evaluate(() => window.ranks.hold());
	await dragTo(page, 'Song 5', 'Song 1', -4);
	await stands(page, ['Song 5', 'Song 1', 'Song 2', 'Song 3', 'Song 4']);
	await dragTo(page, 'Song 4', 'Song 5', -4);
	const both = ['Song 4', 'Song 5', 'Song 1', 'Song 2', 'Song 3'];
	await stands(page, both);
	expect(await page.evaluate(() => window.ranks.sent())).toBe(1);
	await page.evaluate(() => window.ranks.release());
	await expect.poll(() => page.evaluate(() => window.ranks.sent())).toBe(2);
	await page.getByRole('link', { name: 'Played songs' }).click();
	await stands(page, ['Song 4', 'Song 2']);
	await page.getByRole('link', { name: 'Songs', exact: true }).first().click();
	await stands(page, both);
});

test('moves that still wait are made after the person left the list', async ({ page }) => {
	await openFive(page);
	await page.evaluate(() => window.ranks.hold());
	await dragTo(page, 'Song 5', 'Song 1', -4);
	await dragTo(page, 'Song 4', 'Song 5', -4);
	const both = ['Song 4', 'Song 5', 'Song 1', 'Song 2', 'Song 3'];
	await stands(page, both);
	await page.getByRole('link', { name: 'Song 1', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Song 1' })).toBeVisible();
	await page.evaluate(() => window.ranks.release());
	await expect.poll(() => page.evaluate(() => window.ranks.sent())).toBe(2);
	await page.getByRole('link', { name: 'Songs', exact: true }).first().click();
	await stands(page, both);
});

test('a refused move takes the ones behind it along', async ({ page }) => {
	await openFive(page);
	await page.evaluate(() => window.ranks.hold());
	await dragTo(page, 'Song 5', 'Song 2', -4);
	await dragTo(page, 'Song 4', 'Song 5', -4);
	await stands(page, ['Song 1', 'Song 4', 'Song 5', 'Song 2', 'Song 3']);
	await page.evaluate(() => window.ranks.move('s1', 's5', null));
	await page.evaluate(() => window.ranks.release());
	await expect(notice(page, 'The list has changed.')).toBeVisible();
	await stands(page, ['Song 2', 'Song 3', 'Song 4', 'Song 5', 'Song 1']);
	expect(await page.evaluate(() => window.ranks.sent())).toBe(1);
});

test('a refusal reaches a waiting move of a list that was opened again', async ({ page }) => {
	await openFive(page);
	await page.evaluate(() => window.ranks.hold());
	await dragTo(page, 'Song 5', 'Song 2', -4);
	await page.getByRole('link', { name: 'Song 3', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Song 3' })).toBeVisible();
	await page.getByRole('link', { name: 'Songs', exact: true }).first().click();
	await stands(page, FIVE);
	await dragTo(page, 'Song 4', 'Song 3', -4);
	await stands(page, ['Song 1', 'Song 2', 'Song 4', 'Song 3', 'Song 5']);
	await page.evaluate(() => window.ranks.move('s2', null, 's1'));
	await page.evaluate(() => window.ranks.release());
	await expect(notice(page, 'The list has changed.')).toBeVisible();
	await stands(page, ['Song 2', 'Song 1', 'Song 3', 'Song 4', 'Song 5']);
	expect(await page.evaluate(() => window.ranks.sent())).toBe(1);
});

test('a neighbour that was moved meanwhile refuses the move, and the list shows the new order', async ({
	page
}) => {
	await openFive(page);
	await page.evaluate(() => window.ranks.hold());
	await dragTo(page, 'Song 5', 'Song 2', -4);
	await stands(page, ['Song 1', 'Song 5', 'Song 2', 'Song 3', 'Song 4']);
	await page.evaluate(() => window.ranks.move('s1', 's5', null));
	await page.evaluate(() => window.ranks.release());
	await expect(notice(page, 'The list has changed.')).toBeVisible();
	await stands(page, ['Song 2', 'Song 3', 'Song 4', 'Song 5', 'Song 1']);
	await page.getByRole('button', { name: 'Name' }).click();
	await stands(page, FIVE);
	await expect(notice(page, 'The list has changed.')).toHaveCount(0);
});

test('"Move to …" takes a number on another page', async ({ page }) => {
	await openAt(page, '/songs?songs=30');
	await expect(handle(page, 'Song 3')).toBeVisible();
	await menu(page, 'Song 3').click();
	await page.getByRole('menuitem', { name: 'Move to …' }).click();
	const dialog = page.getByRole('dialog', { name: 'Move Song 3' });
	const number = dialog.getByLabel('New number');
	await expect(number).toBeFocused();
	await number.fill('31');
	await dialog.getByRole('button', { name: 'Move', exact: true }).click();
	await expect(dialog.getByText('Enter a number from 1 to 30.')).toBeVisible();
	await expect(number).toBeFocused();
	await page.evaluate(() => window.ranks.hold());
	await number.fill('28');
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(handle(page, 'Song 2')).toBeVisible();
	await expect(handle(page, 'Song 3')).toHaveCount(0);
	await page.evaluate(() => window.ranks.release());
	await expect(page.getByText('Song 3 is now number 28')).toBeVisible();
	await expect(handle(page, 'Song 26')).toBeVisible();
	await page.getByRole('button', { name: 'Go to next page' }).click();
	await stands(page, ['Song 27', 'Song 28', 'Song 3', 'Song 29', 'Song 30']);
	await dragTo(page, 'Song 30', 'Song 28', -4);
	await stands(page, ['Song 27', 'Song 30', 'Song 28', 'Song 3', 'Song 29']);
	await page.goBack();
	await expect(handle(page, 'Song 26')).toBeVisible();
	await page.goForward();
	await stands(page, ['Song 27', 'Song 30', 'Song 28', 'Song 3', 'Song 29']);
});

test('the list on the page of a parent has its own order, handles and "Move to …"', async ({
	page
}) => {
	await openAt(page, '/albums/al1?songs=1&album=12');
	const first = ['Track 1', 'Track 2', 'Track 3', 'Track 4', 'Track 5'];
	await stands(page, first);
	await dragTo(page, 'Track 4', 'Track 2', -4);
	await stands(page, ['Track 1', 'Track 4', 'Track 2', 'Track 3', 'Track 5']);
	await menu(page, 'Track 1').click();
	await page.getByRole('menuitem', { name: 'Move to …' }).click();
	const dialog = page.getByRole('dialog', { name: 'Move Track 1' });
	await dialog.getByLabel('New number').fill('3');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Track 1 is now number 3')).toBeVisible();
	await stands(page, ['Track 4', 'Track 2', 'Track 1', 'Track 3', 'Track 5']);
	await page.getByRole('button', { name: 'New track' }).click();
	await page.getByLabel('Name').fill('Track 0');
	await page.getByRole('button', { name: 'Create track' }).click();
	await expect(page.getByRole('link', { name: 'Active 13' })).toBeVisible();
	await page.getByRole('button', { name: 'Go to last page' }).click();
	await stands(page, ['Track 11', 'Track 12', 'Track 0']);
});

test('a number from other records stays in its row after a move', async ({ page }) => {
	await openAt(page, '/albums?songs=1&album=1&album=2&album=3');
	const rows = () =>
		page.locator('tbody tr').evaluateAll((rows) =>
			rows.map((row) =>
				[...row.querySelectorAll('td')]
					.map((cell) => cell.innerText.trim())
					.join(' ')
					.trim()
			)
		);
	await expect.poll(rows).toEqual(['Album 3 3', 'Album 2 2', 'Album 1 1']);
	await ownOrder(page).click();
	await expect.poll(rows).toEqual(['Album 1 1', 'Album 2 2', 'Album 3 3']);
	await dragTo(page, 'Album 3', 'Album 1', -4);
	await expect.poll(rows).toEqual(['Album 3 3', 'Album 1 1', 'Album 2 2']);
	await page.getByRole('button', { name: 'Name' }).click();
	await expect.poll(rows).toEqual(['Album 1 1', 'Album 2 2', 'Album 3 3']);
	await ownOrder(page).click();
	await expect.poll(rows).toEqual(['Album 3 3', 'Album 1 1', 'Album 2 2']);
});

test('a view keeps the own order, and a change of two people names it', async ({ page }) => {
	const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
	const named = page.locator('[data-slot=view-name]');
	await openAt(page, '/albums?album=1&album=1&album=1');
	await stands(page, ['Album 3', 'Album 2', 'Album 1']);
	await ownOrder(page).click();
	await stands(page, ['Album 1', 'Album 2', 'Album 3']);
	await expect(handle(page, 'Album 1')).toBeVisible();

	await press('Save view');
	const saving = page.getByRole('dialog', { name: 'Save view' });
	await expect(saving).toContainText('the own order');
	await saving.getByLabel('Name').fill('Ranking');
	await saving.getByRole('checkbox', { name: /^For everybody/ }).click();
	await saving.getByRole('button', { name: 'Save view' }).click();
	await expect(named).toHaveText('Ranking');

	await press('Name');
	await expect(named).toHaveText('Ranking, changed');
	await page.getByRole('link', { name: 'Ranking', exact: true }).click();
	await expect(named).toHaveText('Ranking');
	await stands(page, ['Album 1', 'Album 2', 'Album 3']);
	await expect(handle(page, 'Album 1')).toBeVisible();

	await press('Name');
	await page.getByRole('searchbox').fill('Album 1');
	await stands(page, ['Album 1']);
	await page.evaluate(() => window.ranks.searchView('Album'));
	await press('Save');
	const changed = page.getByRole('dialog', { name: /changed this view/ });
	await expect(changed).toContainText('Own order');
	await expect(changed).not.toContainText('Own order, ascending');
	await expect(changed).toContainText('Name, ascending');
});

test('a filtered list and a lens without a sort have handles, others have none', async ({
	page
}) => {
	await openFive(page);
	await page.goto('http://localhost/songs?status=open');
	await stands(page, ['Song 1', 'Song 3', 'Song 5']);
	await dragTo(page, 'Song 5', 'Song 3', -4);
	await stands(page, ['Song 1', 'Song 5', 'Song 3']);
	await page.goto('http://localhost/played');
	await stands(page, ['Song 2', 'Song 4']);
	await expect(handle(page, 'Song 4')).toBeVisible();
	await page.goto('http://localhost/by-name');
	await stands(page, FIVE);
	await expect(ownOrder(page)).toHaveCount(0);
	await page.goto('http://localhost/songs?archived=true');
	await expect(page.getByText('No archived songs.')).toBeVisible();
	await expect(ownOrder(page)).toHaveCount(0);
});

test('a person without the right to change has no handle and no "Move to …"', async ({ page }) => {
	await openFive(page, RECEPTION);
	await expect(ownOrder(page)).toHaveCount(0);
	await expect(handle(page, 'Song 1')).toHaveCount(0);
});

test('a person whose right ended meanwhile reads it, and the list goes back', async ({ page }) => {
	await openFive(page);
	await page.evaluate(() => window.ranks.hold());
	await dragTo(page, 'Song 5', 'Song 2', -4);
	await dragTo(page, 'Song 4', 'Song 5', -4);
	await stands(page, ['Song 1', 'Song 4', 'Song 5', 'Song 2', 'Song 3']);
	await page.evaluate(() => window.ranks.lower());
	await page.evaluate(() => window.ranks.release());
	await expect(notice(page, 'You do not have the right to do this.')).toBeVisible();
	await stands(page, FIVE);
	expect(await page.evaluate(() => window.ranks.sent())).toBe(1);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a finger drags a row by its handle', async ({ page, browserName }) => {
		await openFive(page);
		const [from, to] = [await middleOf(page, 'Song 1'), await middleOf(page, 'Song 3')];
		const finger = await fingerOn(page, browserName, from.x, from.y);
		for (const part of [0.3, 0.6, 1]) await finger.move(from.y + (to.y - from.y + 4) * part);
		await finger.end();
		await stands(page, ['Song 2', 'Song 3', 'Song 1', 'Song 4', 'Song 5']);
	});
});

import { setTimeout as pause } from 'node:timers/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { generateFixtures } from '../src/fixtures.ts';
import { holdBack, holdTasks, open, tabTo, test, type Demo } from './demo.ts';

const HOUR = 3_600_000;
const { set } = Effect.runSync(generateFixtures(Math.floor(Date.now() / HOUR) * HOUR, 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const CARETAKER = set.persons.find(({ role }) => role === 'caretaker')?.id ?? '';
const [, OTHER] = set.persons.filter(({ role }) => role === 'office');
const PHONE = { width: 390, height: 844 };

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const rows = (page: Page) => page.locator('tbody tr');
const cell = (page: Page, row: number, field: string) =>
	rows(page).nth(row).locator(`[data-cell="${field}"]`);
const input = (page: Page) => page.locator('[data-cell-value] input');
const foot = (page: Page, text: string) => page.getByText(text, { exact: true });
const idAt = async (page: Page, row: number) =>
	(await cell(page, row, 'title').getAttribute('data-row')) ?? '';
const across = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const detailsOf = (demo: Demo, id: string) => Effect.runPromise(demo.client.RepairDetails({ id }));
const storedOf = async (demo: Demo, id: string) => (await detailsOf(demo, id))?.record;
const changeByOther = (demo: Demo, id: string, changes: object) =>
	demo.clientOf(OTHER?.id ?? '').pipe(
		Effect.flatMap((client) => client.UpdateRepair({ id, revision: 1, changes })),
		Effect.scoped,
		Effect.runPromise
	);

const list = async (page: Page, demo: Demo, options: Parameters<typeof open>[2] = {}) => {
	const opened = await open(page, demo, { path: '/repairs', ...options });
	await expect(page.locator('[data-cell]').first()).toBeVisible();
	return opened;
};

const slowDown = (page: Page, wait: number) =>
	page.route('**/api/', async (route) => {
		const isSave = route.request().postData()?.includes('"tag":"UpdateRepair"');
		if (isSave) await pause(wait);
		await route.fallback();
	});

for (const wait of [0, 300, 3000])
	test(`twenty values typed with Enter alone each reach their own record when an answer takes ${wait} ms`, async ({
		page,
		start
	}) => {
		const demo = await start(few);
		await slowDown(page, wait);
		await list(page, demo);
		const ids = await Promise.all(Array.from({ length: 21 }, (_, row) => idAt(page, row)));
		const untouched = (await detailsOf(demo, ids[20] ?? ''))?.history.length ?? 0;
		await tabTo(cell(page, 0, 'roomId'));
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowRight');
		await expect(cell(page, 0, 'cost')).toBeFocused();
		await page.keyboard.press('Enter');
		for (let row = 0; row < 20; row += 1) {
			await page.keyboard.type(String(100 + row));
			await page.keyboard.press('Enter');
		}
		await expect(cell(page, 20, 'cost').locator('input')).toBeFocused();
		await page.keyboard.press('Escape');
		const typed = Array.from({ length: 20 }, (_, row) => 100 + row);
		const stored = () =>
			Promise.all(ids.slice(0, 20).map(async (id) => (await storedOf(demo, id))?.cost));
		await expect.poll(stored).toEqual(typed);
		const entries = await Promise.all(
			ids.map(async (id) => ((await detailsOf(demo, id))?.history.length ?? 0) - untouched)
		);
		expect(entries).toEqual([...Array.from({ length: 20 }, () => 1), 0]);
		await expect(cell(page, 19, 'cost')).toContainText('119');
	});

test('a value typed over a save whose answer got lost follows it, and nobody sees a conflict', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	await Effect.runPromise(demo.dropReplyTo('UpdateRepair'));
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('120');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Shift+Enter');
	await expect(cell(page, 0, 'cost').locator('input')).toHaveValue('120');
	await page.keyboard.type('300');
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await storedOf(demo, id))?.cost).toBe(300);
	const texts = JSON.stringify((await detailsOf(demo, id))?.history.slice(0, 2));
	expect(texts.indexOf('300')).toBeGreaterThan(-1);
	expect(texts.lastIndexOf('120')).toBeGreaterThan(texts.indexOf('300'));
	expect((await storedOf(demo, id))?.revision).toBe(3);
	await expect(page.getByText('while you typed')).toHaveCount(0);
});

test('an answer leaves the open input alone, and the second of two people chooses between both values', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await slowDown(page, 500);
	await list(page, demo);
	const [first = '', second = '', other = ''] = await Promise.all(
		[0, 1, 4].map((row) => idAt(page, row))
	);
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('140');
	await changeByOther(demo, first, { cost: 300 });
	await changeByOther(demo, second, { cost: 300 });
	await changeByOther(demo, other, { cost: 7001 });
	await page.keyboard.press('Enter');
	const open = cell(page, 1, 'cost').locator('input');
	await expect(open).toBeFocused();
	await page.keyboard.type('140');
	await expect(cell(page, 4, 'cost')).toContainText('7,001');
	await expect(foot(page, '1 value is not saved.')).toBeVisible();
	await expect(open).toBeFocused();
	await expect(open).toHaveValue('140');
	await page.keyboard.press('Enter');
	await expect(foot(page, '2 values are not saved.')).toBeVisible();
	await page.keyboard.press('Escape');
	await button(page, 'Go to next').click();
	await expect(cell(page, 0, 'cost').locator('input')).toHaveValue('140');
	await expect(foot(page, `${OTHER?.name} changed it to 300 while you typed.`)).toBeVisible();
	await button(page, 'Use 300').click();
	await expect(cell(page, 0, 'cost')).toHaveText('300');
	await button(page, 'Go to next').click();
	await expect(cell(page, 1, 'cost').locator('input')).toHaveValue('140');
	await button(page, 'Save 140').click();
	await expect.poll(async () => (await storedOf(demo, second))?.cost).toBe(140);
	await expect(button(page, 'Go to next')).toHaveCount(0);
	expect(await storedOf(demo, first)).toMatchObject({ cost: 300, revision: 2 });
});

test('two people who change two fields of one record keep both', async ({ page, start }) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('140');
	await changeByOther(demo, id, { title: 'Hinge is loose' });
	await page.keyboard.press('Enter');
	await expect
		.poll(async () => storedOf(demo, id))
		.toMatchObject({ cost: 140, title: 'Hinge is loose' });
	await expect(page.getByText('while you typed')).toHaveCount(0);
});

test('a value that waits behind another one of its record leaves the change of somebody else', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	const before = await storedOf(demo, id);
	const [theirs, own] = set.rooms.filter((room) => room.id !== before?.roomId);
	await changeByOther(demo, id, { roomId: theirs?.id });
	const saves = await holdBack(page, 'UpdateRepair');
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('140');
	await page.keyboard.press('Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await expect(cell(page, 1, 'cost').locator('input')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(cell(page, 1, 'cost')).toBeFocused();
	await cell(page, 0, 'roomId').focus();
	await page.keyboard.press('Enter');
	await expect(page.getByLabel('Search room')).toBeFocused();
	await page.keyboard.type(own?.name ?? '');
	await page
		.getByRole('option', { name: own?.name ?? '' })
		.first()
		.click();
	await expect(cell(page, 0, 'roomId')).toContainText(own?.name ?? '');
	saves.release();
	await expect(foot(page, '1 value is not saved.')).toBeVisible();
	expect(await storedOf(demo, id)).toMatchObject({ cost: 140, roomId: theirs?.id });
});

const typeCost = async (page: Page, value: string) => {
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await expect(cell(page, 0, 'cost').locator('input')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type(value);
	await page.keyboard.press('Enter');
	await expect(cell(page, 1, 'cost').locator('input')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(cell(page, 1, 'cost')).toBeFocused();
};

test('a value typed back before the answer is saved after it', async ({ page, start }) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	const before = await storedOf(demo, id);
	const saves = await holdBack(page, 'UpdateRepair');
	await typeCost(page, '140');
	await expect.poll(() => saves.held.length).toBe(1);
	await typeCost(page, String(before?.cost));
	saves.release();
	await expect.poll(async () => (await storedOf(demo, id))?.revision).toBe(3);
	expect(await storedOf(demo, id)).toMatchObject({ cost: before?.cost });
});

test('a value typed after a saved one leaves the change that no read showed yet', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	const shown = await cell(page, 0, 'cost').innerText();
	await changeByOther(demo, id, { cost: 300 });
	const reads = await holdBack(page, 'RepairPage');
	await cell(page, 0, 'title').getByRole('link').focus();
	await page.keyboard.press('F2');
	await expect(cell(page, 0, 'title').locator('input')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('Hinge is loose');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Escape');
	await expect(cell(page, 1, 'title').getByRole('link')).toBeFocused();
	await expect.poll(() => reads.held.length).toBeGreaterThan(0);
	await expect(cell(page, 0, 'title')).toContainText('Hinge is loose');
	expect(await cell(page, 0, 'cost').innerText()).toBe(shown);
	await typeCost(page, '140');
	await expect(foot(page, '1 value is not saved.')).toBeVisible();
	expect(await storedOf(demo, id)).toMatchObject({ cost: 300, title: 'Hinge is loose' });
});

test('a refused value says why at its cell, stays there while the person walks on, and Escape brings the old one back', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	const before = String((await storedOf(demo, id))?.cost);
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('200000');
	await page.keyboard.press('Enter');
	const why = foot(page, 'Not saved. Enter a whole number from 0 to 100,000.');
	await expect(why).toBeVisible();
	await expect(why).toHaveRole('alert');
	await expect(input(page)).toBeFocused();
	await expect(input(page)).toHaveAttribute('aria-invalid', 'true');
	await expect(input(page)).toHaveAccessibleDescription(/Enter a whole number from 0 to 100,000\./);
	await page.getByRole('heading', { level: 1 }).click();
	await expect(foot(page, '1 value is not saved.')).toBeVisible();
	await expect(cell(page, 0, 'cost')).toContainText('200,000');
	await cell(page, 2, 'cost').focus();
	await page.keyboard.press('Enter');
	await expect(cell(page, 2, 'cost').locator('input')).toBeFocused();
	await expect(why).toHaveCount(0);
	await button(page, 'Go to next').click();
	await expect(input(page)).toHaveValue('200000');
	await expect(why).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(cell(page, 0, 'cost')).toBeFocused();
	await expect(cell(page, 0, 'cost')).toContainText(Number(before).toLocaleString('en'));
	await expect(foot(page, '1 value is not saved.')).toHaveCount(0);
	expect(await storedOf(demo, id)).toMatchObject({ revision: 1 });
});

test('a value for a repair that somebody archived meanwhile stays typed at its row, also after a visit elsewhere', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('140');
	await Effect.runPromise(demo.client.ArchiveRepair({ id }));
	await page.keyboard.press('Enter');
	await expect(foot(page, '1 value is not saved.')).toBeVisible();
	await page.getByRole('link', { name: 'Parts', exact: true }).click();
	await expect(page).toHaveURL(/\/parts$/);
	await page.getByRole('link', { name: 'Repairs', exact: true }).click();
	await expect(foot(page, '1 value is not saved.')).toBeVisible();
	await button(page, 'Go to next').click();
	expect(await idAt(page, 0)).toBe(id);
	await expect(cell(page, 0, 'cost').locator('input')).toHaveValue('140');
	await expect(page.getByText(/^Not saved\. .+/)).toBeVisible();
});

test('a person without the right to change and an archived repair get no editor', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: '/rooms', person: CARETAKER });
	await expect(page.getByRole('table')).toBeVisible();
	await expect(page.locator('tbody tr').getByRole('link').first()).toBeVisible();
	await expect(page.getByRole('grid')).toHaveCount(0);
	await expect(page.locator('[data-change]')).toHaveCount(0);

	const archived = set.repairs[0]?.id ?? '';
	await Effect.runPromise(demo.client.ArchiveRepair({ id: archived }));
	const office = await page.context().browser()?.newPage();
	if (!office) throw new Error('No browser');
	await list(office, demo, { path: '/repairs?archived=true' });
	const closed = cell(office, 0, 'cost');
	await closed.focus();
	await expect(closed).toHaveAttribute('aria-readonly', 'true');
	await expect(closed).toHaveAccessibleDescription('You cannot change this repair.');
	await office.keyboard.press('Enter');
	await office.keyboard.press('F2');
	await closed.hover();
	await expect(office.locator('[data-change], [data-cell-value]')).toHaveCount(0);
	await office.setViewportSize({ width: 390, height: 844 });
	const pencil = button(office, 'Change "Cost in coins" row by row');
	await office.getByRole('link', { name: /^Active \d/ }).click();
	await expect(pencil).toBeEnabled();
	await office.getByRole('link', { name: /^Archived \d/ }).click();
	await expect(closed).toHaveAttribute('aria-readonly', 'true');
	await expect(pencil).toHaveCount(0);
	await office.close();
});

test('the keyboard reaches each editor of a row and comes back to the cell, and each says its value and its record', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	const { title = '' } = (await storedOf(demo, id)) ?? {};
	const editor = (field: string) => page.getByRole('group', { name: `${field} of ${title}` });
	await tabTo(cell(page, 0, 'title').getByRole('link'));
	await page.keyboard.press('F2');
	await expect(editor('Title').getByLabel('Title')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(editor('Room').getByLabel('Search room')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(editor('Due on').getByLabel('Due on')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(editor('Cost in coins').getByLabel('Cost in coins')).toBeFocused();
	await page.keyboard.type('55');
	await page.keyboard.press('Shift+Tab');
	await expect(editor('Due on').getByLabel('Due on')).toBeFocused();
	await expect(page.getByRole('status').filter({ hasText: 'saved' })).toHaveText(
		`Cost in coins of ${title} saved.`
	);
	await page.keyboard.press('Escape');
	await expect(cell(page, 0, 'due')).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(cell(page, 1, 'due')).toBeFocused();
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await expect(cell(page, 1, 'title').getByRole('link')).toBeFocused();
	expect(await storedOf(demo, id)).toMatchObject({ cost: 55, revision: 2 });
	const next = await idAt(page, 1);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(new RegExp(`/repairs/${next}$`));
});

test('a changed row keeps its place in a sorted list until the person sorts again', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo, { path: '/repairs?sort=cost.asc' });
	const id = await idAt(page, 1);
	await cell(page, 1, 'cost').hover();
	await cell(page, 1, 'cost')
		.getByRole('button', { name: /^Change "Cost in coins" of / })
		.click();
	await expect(input(page)).toBeFocused();
	await page.keyboard.type('99999');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Escape');
	await expect(foot(page, '1 repair is out of order.')).toBeVisible();
	expect(await idAt(page, 1)).toBe(id);
	await button(page, 'Sort again').click();
	await expect(foot(page, '1 repair is out of order.')).toHaveCount(0);
	expect(await idAt(page, 1)).not.toBe(id);
});

test('a row that left its lens stays in grey until the person updates the list', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo, { path: '/overdue' });
	const [id, count] = [await idAt(page, 0), await rows(page).count()];
	await cell(page, 0, 'due').focus();
	await page.keyboard.press('Enter');
	await input(page).fill('2030-01-05');
	await page.keyboard.press('Enter');
	await expect(cell(page, 1, 'due').locator('input')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(foot(page, '1 repair no longer fits.')).toBeVisible();
	expect(await idAt(page, 0)).toBe(id);
	await button(page, 'Update list').click();
	await expect(rows(page)).toHaveCount(count - 1);
	expect(await idAt(page, 0)).not.toBe(id);
});

test('what a person types before the first editor or the next page arrives lands in its cells', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 24);
	for (const late of ['**/*.js', '**/api/'])
		await page.route(late, async (route) => {
			await pause(700);
			await route.fallback();
		});
	await cell(page, 24, 'cost').focus();
	await page.keyboard.press('Enter');
	for (const value of ['41', '42', '43']) {
		await page.keyboard.type(value);
		if (value !== '43') await page.keyboard.press('Enter');
	}
	await expect(foot(page, 'Page 2 of 4')).toBeVisible();
	await expect(cell(page, 1, 'cost').locator('input')).toHaveValue('43');
	await expect(cell(page, 1, 'cost').locator('input')).toBeFocused();
	const next = await idAt(page, 0);
	await page.keyboard.press('Escape');
	await expect
		.poll(() => Promise.all([id, next].map(async (each) => (await storedOf(demo, each))?.cost)))
		.toEqual([41, 42]);
	expect(await storedOf(demo, await idAt(page, 1))).toMatchObject({ revision: 1 });
});

test('a key pressed while the editor opens follows the ones before it', async ({ page, start }) => {
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	const typed = Promise.withResolvers<void>();
	await page.route('**/*.js', async (route) => {
		await typed.promise;
		await route.fallback();
	});
	await page.evaluate(() => {
		const press = ({ target }: FocusEvent) => {
			if (!(target instanceof HTMLInputElement)) return;
			document.removeEventListener('focusin', press);
			queueMicrotask(() => document.execCommand('insertText', false, '0'));
		};
		document.addEventListener('focusin', press);
	});
	await cell(page, 0, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('20');
	typed.resolve();
	await expect(input(page)).toHaveValue('200');
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await storedOf(demo, id))?.cost).toBe(200);
});

test('a list on the page of a room has the same editors, and a link that a person follows saves what they typed', async ({
	page,
	start
}) => {
	const demo = await start(few);
	const room = set.repairs.find(({ archived }) => !archived)?.roomId ?? '';
	await list(page, demo, { path: `/rooms/${room}` });
	const repairs = page.getByRole('region', { name: 'Repairs', exact: true });
	const cost = repairs.locator('[data-cell="cost"]').first();
	const id = (await cost.getAttribute('data-row')) ?? '';
	await cost.focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('77');
	await page.getByRole('link', { name: 'Locations', exact: true }).click();
	await expect(page).toHaveURL(/\/locations$/);
	await expect.poll(async () => (await storedOf(demo, id))?.cost).toBe(77);
});

const costBelow = (page: Page) => cell(page, 2, 'cost');
const searchOf = (page: Page) => page.getByRole('searchbox', { name: 'Search active repairs' });

for (const { way, leaves, ends } of [
	{
		way: 'a link',
		leaves: (page: Page) => page.getByRole('link', { name: 'Locations', exact: true }).click(),
		ends: (page: Page) => expect(page).toHaveURL(/\/locations$/)
	},
	{
		way: 'the heading',
		leaves: (page: Page) => page.getByRole('heading', { level: 1 }).click(),
		ends: (page: Page) => expect(input(page)).toHaveCount(0)
	},
	{
		way: 'the pencil of another row',
		leaves: async (page: Page) => {
			await costBelow(page).hover();
			await costBelow(page)
				.getByRole('button', { name: /^Change "Cost in coins" of/ })
				.click();
		},
		ends: (page: Page) => expect(costBelow(page).locator('input')).toBeFocused()
	},
	{
		way: 'another cell and types there',
		leaves: async (page: Page) => {
			await costBelow(page).click({ position: { x: 4, y: 4 } });
			await page.keyboard.press('Enter');
			await page.keyboard.type('55');
			await page.keyboard.press('Enter');
		},
		ends: (page: Page) => expect(costBelow(page)).toContainText('55')
	},
	{
		way: 'the search and types there',
		leaves: async (page: Page) => {
			await searchOf(page).click();
			await page.keyboard.type('Lock');
		},
		ends: async (page: Page) => {
			await expect(input(page)).toHaveCount(0);
			await page.keyboard.type(' sticks');
			await expect(searchOf(page)).toHaveValue('Lock sticks');
		}
	}
])
	test(`a value typed before its editor opens is saved after a person presses ${way}`, async ({
		page,
		start
	}) => {
		const tasks = await holdTasks(page);
		const demo = await start(few);
		const { settled } = await list(page, demo);
		await settled();
		const [first, second] = [await idAt(page, 0), await idAt(page, 2)];
		const other = (await storedOf(demo, second))?.cost;
		await cell(page, 0, 'cost').focus();
		await tasks.fromNow();
		await page.keyboard.press('Enter');
		await page.keyboard.type('77');
		await leaves(page);
		await tasks.release();
		await expect.poll(async () => (await storedOf(demo, first))?.cost).toBe(77);
		await ends(page);
		const typed = way.startsWith('another cell') ? 55 : other;
		await expect.poll(async () => (await storedOf(demo, second))?.cost).toBe(typed);
	});

test('a person who presses elsewhere while the editor never arrives reads that and leaves the page', async ({
	page,
	start
}) => {
	const demo = await start(few);
	const { settled } = await list(page, demo);
	await settled();
	await page.route('**/*.js', () => undefined);
	const typeAndPress = async (target: Locator) => {
		await cell(page, 0, 'cost').focus();
		await page.keyboard.press('Enter');
		await page.keyboard.type('77');
		await target.click();
	};
	await typeAndPress(page.getByRole('heading', { level: 1 }));
	await expect(page.getByRole('alert')).toContainText('The editor did not arrive.');
	await typeAndPress(page.getByRole('link', { name: 'Locations', exact: true }));
	await expect(page).toHaveURL(/\/locations$/);
});

test('a choice, a yes or no and a relation are picked in the cell and saved at once', async ({
	page,
	start
}) => {
	await page.addInitScript(() =>
		localStorage.setItem('admin/1/columns.Repairs', JSON.stringify({ internal: true }))
	);
	const demo = await start(few);
	await list(page, demo);
	const id = await idAt(page, 0);
	const before = await storedOf(demo, id);
	const room = set.rooms.find((each) => each.id !== before?.roomId);
	await cell(page, 0, 'internal').focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('checkbox', { name: 'Internal' })).toBeFocused();
	await page.keyboard.press('Space');
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await storedOf(demo, id))?.internal).toBe(!before?.internal);
	await expect(cell(page, 1, 'internal').getByRole('checkbox')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(cell(page, 1, 'internal')).toBeFocused();
	await cell(page, 0, 'roomId').focus();
	await page.keyboard.press('Enter');
	await expect(page.getByLabel('Search room')).toBeFocused();
	await page.keyboard.type(room?.name ?? '');
	await page
		.getByRole('option', { name: room?.name ?? '' })
		.first()
		.click();
	await expect.poll(async () => (await storedOf(demo, id))?.roomId).toBe(room?.id);
	await expect(cell(page, 0, 'roomId')).toContainText(room?.name ?? '');

	await list(page, demo, { path: '/rooms' });
	const name = (await cell(page, 0, 'name').textContent()) ?? '';
	await cell(page, 0, 'type').focus();
	await page.keyboard.press('Enter');
	await page.getByRole('option').first().click();
	await expect(page.getByRole('status').filter({ hasText: 'saved' })).toHaveText(
		`Type of ${name} saved.`
	);
});

test('on a phone the pencil in the head opens a drawer that goes from row to row', async ({
	page,
	start
}) => {
	await page.setViewportSize(PHONE);
	const demo = await start(few);
	await page.route('**/api/', async (route) => {
		if (!route.request().postData()?.includes('"tag":"RepairCount"')) return route.fallback();
		const answer = await route.fetch();
		const body = (await answer.text()).replace(/"value":\d+/, '"value":1480');
		return route.fulfill({ response: answer, body });
	});
	await list(page, demo);
	const [first, second, third] = await Promise.all([0, 1, 2].map((row) => idAt(page, row)));
	const wide = await across(page);
	const cost = page.getByRole('dialog').getByLabel('Cost in coins', { exact: true });
	await button(page, 'Change "Cost in coins" row by row').click();
	const drawer = page.locator('[data-slot=drawer-content]');
	await expect(drawer).toContainText(', 1 of 1,480');
	await expect(drawer).toContainText('Now ');
	await expect(cost).toBeFocused();
	await cost.fill('61');
	await button(page, 'Save and next').click();
	await expect(drawer).toContainText(', 2 of 1,480');
	await cost.fill('200000');
	await button(page, 'Save and next').click();
	await expect(drawer).toContainText('Not saved. Enter a whole number from 0 to 100,000.');
	await cost.fill('62');
	await button(page, 'Next repair').click();
	await expect(drawer).toContainText(', 3 of 1,480');
	await button(page, 'Previous repair').click();
	await expect(cost).toHaveValue('62');
	await button(page, 'Close').click();
	await expect(drawer).toHaveCount(0);
	await expect
		.poll(() =>
			Promise.all([first, second].map(async (id) => (await storedOf(demo, id ?? ''))?.cost))
		)
		.toEqual([61, 62]);
	expect(await storedOf(demo, third ?? '')).toMatchObject({ revision: 1 });
	expect(await across(page)).toBe(wide);
});

test('a finger that rests on a value opens the drawer at its row and leaves the record closed', async ({
	page,
	start
}) => {
	await page.setViewportSize(PHONE);
	const demo = await start(few);
	await list(page, demo);
	const room = cell(page, 2, 'roomId');
	await expect(button(page, 'Change "Room" row by row')).toBeVisible();
	await room.dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
	await expect(page.getByRole('dialog')).toContainText(/, 3 of \d+/);
	await room.dispatchEvent('pointerup', { pointerType: 'touch', bubbles: true });
	await room.dispatchEvent('click', { bubbles: true });
	await expect(
		page.getByRole('dialog').getByRole('combobox', { name: 'Room', exact: true })
	).toBeVisible();
	await expect(page).toHaveURL(/\/repairs$/);
});

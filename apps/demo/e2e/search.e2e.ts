import { expect, type Page } from '@playwright/test';
import { quotedSet, set, open, standsStill, test } from './demo.ts';

const few = { ...quotedSet, bookings: set.bookings.slice(0, 40) };
const [room, other] = set.rooms.filter(({ status }) => status === 'open') as [
	(typeof set.rooms)[number],
	(typeof set.rooms)[number]
];
const CODE = '**/assets/search-*.js';

const field = (page: Page) => page.getByRole('combobox', { name: 'Search', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Search', exact: true });
const opener = (page: Page) => page.getByRole('button', { name: 'Search everything' });
const marked = (page: Page) => page.locator('[role=option][data-highlighted]');
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const openList = async (page: Page, demo: Parameters<typeof open>[1], path: string) => {
	await open(page, demo, { path });
	await expect(page.getByRole('row').nth(1)).toBeVisible();
};
const openSearch = async (page: Page) => {
	await page.keyboard.press('ControlOrMeta+k');
	await expect(field(page)).toBeFocused();
};

test.use({ viewport: { width: 1440, height: 900 } });

test('a person opens a record with the keyboard alone', async ({ page, start }) => {
	await openList(page, await start(few), '/repairs');
	await openSearch(page);
	await page.keyboard.type(room.name);
	const row = page.getByRole('group', { name: 'Rooms' }).getByRole('option').first();
	await expect(row).toContainText(room.name);
	while ((await marked(page).textContent()) !== (await row.textContent()))
		await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(heading(page, room.name)).toBeVisible();
	await expect(dialog(page)).toHaveCount(0);
	await page.goBack();
	await expect(heading(page, 'Repairs')).toBeVisible();
});

test('Ctrl and Enter open the marked row in a new tab, and the search stays', async ({
	page,
	context,
	start
}) => {
	await openList(page, await start(few), '/repairs');
	await openSearch(page);
	await page.keyboard.type('locations');
	await expect(marked(page)).toContainText('Locations');
	const [tab] = await Promise.all([
		context.waitForEvent('page'),
		page.keyboard.press('ControlOrMeta+Enter')
	]);
	await expect.poll(() => new URL(tab.url()).pathname).toBe('/locations');
	await expect(field(page)).toHaveValue('locations');
	expect(new URL(page.url()).pathname).toBe('/repairs');
});

for (const [way, opens] of [
	['the button', (page: Page) => opener(page).click()],
	['the key', (page: Page) => page.keyboard.press('ControlOrMeta+k')],
	['the key with Caps Lock', (page: Page) => page.keyboard.press('ControlOrMeta+K')]
] as const)
	test(`Escape closes the search that ${way} opened, and the focus goes back`, async ({
		page,
		start
	}) => {
		await openList(page, await start(few), '/rooms');
		const before =
			way === 'the button' ? opener(page) : page.getByRole('link', { name: room.name }).first();
		if (way !== 'the button') await before.focus();
		await opens(page);
		await expect(field(page)).toBeFocused();
		await page.keyboard.type('zz');
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toHaveCount(0);
		await expect(before).toBeFocused();
	});

test('a half-filled form is as it was after a search', async ({ page, start }) => {
	await open(page, await start(few), { path: `/rooms/${room.id}/edit` });
	const name = page.getByRole('textbox', { name: 'Name', exact: true });
	await name.fill('Half a na');
	await openSearch(page);
	await page.keyboard.type(other.name);
	await expect(page.getByRole('option').first()).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(name).toBeFocused();
	await expect(name).toHaveValue('Half a na');
	expect(new URL(page.url()).pathname).toBe(`/rooms/${room.id}/edit`);

	await openSearch(page);
	await page.keyboard.type('locations');
	await expect(marked(page)).toContainText('Locations');
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
	await expect(name).toHaveValue('Half a na');
});

test('a slash goes to the search of the list, and a question mark shows the keys', async ({
	page,
	start
}) => {
	await openList(page, await start(few), '/rooms');
	await page.keyboard.press('/');
	const own = page.getByRole('searchbox', { name: 'Search rooms' });
	await expect(own).toBeFocused();
	await page.keyboard.type('?/');
	await expect(own).toHaveValue('?/');
	await own.fill('');
	await own.blur();
	await page.keyboard.press('?');
	const keys = page.getByRole('dialog', { name: 'Keys' });
	await expect(keys).toContainText('Search everything');
	await page.keyboard.press('Escape');
	await expect(keys).toHaveCount(0);

	await page.getByRole('link', { name: 'House rules' }).click();
	await expect(heading(page, 'House rules')).toBeVisible();
	await page.keyboard.press('/');
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue('');
});

test('the key works while the search is on its way, and no letter goes into the form behind', async ({
	page,
	start
}) => {
	const gate = Promise.withResolvers<void>();
	await page.route(CODE, async (route) => {
		await gate.promise;
		return route.continue();
	});
	await open(page, await start(few), { path: `/rooms/${room.id}/edit` });
	const name = page.getByRole('textbox', { name: 'Name', exact: true });
	await name.focus();
	await page.keyboard.press('ControlOrMeta+k');
	await expect(page.getByText('Opening the search...')).toBeVisible();
	await page.keyboard.type('locatix');
	await page.keyboard.press('Backspace');
	await expect(page.getByText('locati', { exact: true })).toBeVisible();
	gate.resolve();
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue('locati');
	await page.keyboard.type('ons');
	await expect(field(page)).toHaveValue('locations');
	await expect(marked(page)).toContainText('Locations');
	await page.keyboard.press('Escape');
	await expect(name).toHaveValue(room.name);
});

test('a person puts a missing letter into the middle of the text', async ({ page, start }) => {
	await openList(page, await start(few), '/rooms');
	await openSearch(page);
	await page.keyboard.type('locatins');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.type('o');
	await expect(field(page)).toHaveValue('locations');
	await expect(marked(page)).toContainText('Locations');
});

test('a person reads that the search did not arrive, and closes it', async ({ page, start }) => {
	await page.route(CODE, (route) => route.abort());
	await open(page, await start(few), { path: '/rooms' });
	await opener(page).click();
	const told = page.getByText('The search did not arrive.');
	await expect(told).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(told).toHaveCount(0);
});

test('the search opens after the list of keys did not arrive', async ({ page, start }) => {
	await page.route('**/assets/keys-*.js', (route) => route.abort());
	await openList(page, await start(few), '/rooms');
	await page.keyboard.press('?');
	const told = page.getByText('The list of keys did not arrive.');
	await expect(told).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(told).toHaveCount(0);
	await page.keyboard.press('?');
	await expect(told).toBeVisible();
	await openSearch(page);
	await expect(told).toHaveCount(0);
});

test('nothing moves when the answer comes: the box keeps its size and the mark its row', async ({
	page,
	start
}) => {
	await openList(page, await start(few), '/rooms');
	const gate = Promise.withResolvers<void>();
	await page.route('**/api/', async (route) => {
		if ((route.request().postData() ?? '').includes('PilasterSearch')) await gate.promise;
		return route.continue();
	});
	await openSearch(page);
	await page.keyboard.type('ro');
	await expect(page.getByRole('option').nth(1)).toBeVisible();
	await page.keyboard.press('ArrowDown');
	const mark = await marked(page).textContent();
	await standsStill(page);
	const box = await dialog(page).boundingBox();
	const place = await marked(page).boundingBox();
	await expect(dialog(page).getByRole('status')).toHaveText('Searching...');
	gate.resolve();
	await expect(dialog(page).getByRole('status')).toHaveText(/\d+ matches$/);
	expect(await marked(page).textContent()).toBe(mark);
	expect(await marked(page).boundingBox()).toEqual(place);
	expect(await dialog(page).boundingBox()).toEqual(box);
});

test('an action from the search has its form in focus, and closing it leads back to the page', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: `/rooms/${room.id}` });
	await expect(heading(page, room.name)).toBeVisible();
	await openSearch(page);
	await page.keyboard.type('calendar');
	await expect(marked(page)).toContainText(`Calendar link of ${room.name}`);
	await page.keyboard.press('Enter');
	const form = page.getByRole('dialog', { name: `Calendar link of ${room.name}` });
	await expect(form.locator(':focus')).toHaveCount(1);
	await expect(dialog(page)).toHaveCount(0);
	await expect(form.locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(form).toHaveCount(0);
	await expect(page.locator('main :focus')).toHaveCount(1);
});

test('a finger opens the search on a phone, with the field under the results', async ({
	browser,
	start
}) => {
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true
	});
	const page = await context.newPage();
	await open(page, await start(few), { path: '/repairs' });
	await opener(page).tap();
	await expect(field(page)).toBeFocused();
	await field(page).fill(room.name);
	const row = page.getByRole('group', { name: 'Rooms' }).getByRole('option').first();
	await expect(row).toContainText(room.name);
	const [results, input] = await Promise.all([row.boundingBox(), field(page).boundingBox()]);
	expect((results?.y ?? 0) + (results?.height ?? 0)).toBeLessThan(input?.y ?? 0);
	expect(results?.height).toBeGreaterThanOrEqual(44);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
	await row.tap();
	await expect(heading(page, room.name)).toBeVisible();
	await expect(dialog(page)).toHaveCount(0);

	await opener(page).tap();
	await expect(dialog(page)).toBeVisible();
	await standsStill(page);
	await dialog(page).getByRole('button', { name: 'Close' }).tap();
	await expect(dialog(page)).toHaveCount(0);
	await context.close();
});

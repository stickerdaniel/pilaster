import { expect, type Page } from '@playwright/test';
import { holdTasks, open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 60), quotes: [] };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const filter = (page: Page) => button(page, 'Filter');
const editor = (page: Page, name: string) => page.getByRole('dialog', { name });
const option = (page: Page, name: string) => page.getByRole('option', { name, exact: true });
const rows = (page: Page) => page.locator('tbody tr');

test('the keyboard alone sets, changes and removes a filter, and nothing on the page moves', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const { settled } = await open(page, await start(few));
	await settled();
	const places = () =>
		page.evaluate(() =>
			['input[type=search]', 'main table', '[aria-label=Filters]'].map((target) => {
				const { x, y } = document.querySelector(target)?.getBoundingClientRect() ?? {};
				return [x, y];
			})
		);
	const before = await places();
	const stays = async () => expect(await places()).toEqual(before);
	expect(before.flat()).not.toContain(undefined);

	await page.keyboard.press('f');
	await expect(page.getByRole('combobox', { name: 'Find a filter' })).toBeFocused();
	await stays();
	await page.keyboard.type('stat');
	await page.keyboard.press('Enter');
	await expect(editor(page, 'Status')).toBeVisible();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\?status=\w+$/);
	await stays();
	await page.keyboard.press('Escape');
	await expect(editor(page, 'Status')).toBeHidden();
	const chip = page.getByRole('button', { name: /^Status: / });
	await expect(chip).toBeFocused();
	await stays();

	await page.keyboard.press('Enter');
	await expect(editor(page, 'Status')).toBeVisible();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(chip).toHaveText(/ or /);
	await page.keyboard.press('Escape');
	await expect(chip).toBeFocused();
	await stays();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', { name: /^Remove the filter Status/ })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/bookings$/);
	await expect(filter(page)).toBeFocused();
	await stays();
});

test('the keys pressed right after a chip opens reach its editor', async ({ page, start }) => {
	const tasks = await holdTasks(page);
	await open(page, await start(few), { path: '/bookings?status=requested' });
	const chip = page.getByRole('button', { name: /^Status: / });
	await chip.focus();
	for (const text of ['Status: Requested or Confirmed', 'Status: Requested']) {
		await tasks.fromNextPopup();
		await page.keyboard.press('Enter');
		await expect(editor(page, 'Status')).toBeVisible();
		await page.keyboard.press('ArrowDown');
		await tasks.release();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(chip).toHaveText(text);
		await page.keyboard.press('Escape');
		await expect(editor(page, 'Status')).toBeHidden();
		await expect(chip).toBeFocused();
	}
});

test('the keyboard sets a text, days and a number, and Enter leads back to the chip', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const { settled } = await open(page, await start(few), { path: '/repairs' });
	await settled();
	const choose = async (name: string) => {
		await page.keyboard.press('f');
		await expect(page.getByRole('combobox', { name: 'Find a filter' })).toBeFocused();
		await page.keyboard.type(name);
		await page.keyboard.press('Enter');
		await expect(editor(page, name)).toBeVisible();
	};
	await choose('Description');
	await expect(page.getByRole('textbox', { name: 'Contains' })).toBeFocused();
	await page.keyboard.type('door');
	await page.keyboard.press('Enter');
	await expect(editor(page, 'Description')).toBeHidden();
	await expect(button(page, 'Description: contains "door"')).toBeFocused();
	await expect(page).toHaveURL(/\/repairs\?description=door$/);

	await choose('Cost in coins');
	await expect(page.getByRole('textbox', { name: 'At least' })).toBeFocused();
	await page.keyboard.type('20');
	await page.keyboard.press('Enter');
	await expect(button(page, 'Cost in coins: from 20')).toBeFocused();

	await choose('Due on');
	await expect(button(page, 'Upcoming')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/due=\d{4}-\d\d-\d\d\.\.(&|$)/);
	await expect(button(page, 'Upcoming')).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', { name: /^Due on: from/ })).toBeFocused();
});

test('the keyboard picks "Has a value", and it takes the place of "No ..."', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const { settled } = await open(page, await start(few), { path: '/repairs?tags=' });
	await settled();
	const chip = page.getByRole('button', { name: /^Tags: / });
	await chip.focus();
	await page.keyboard.press('Enter');
	await expect(option(page, 'No tags')).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('ArrowDown');
	await expect(option(page, 'No tags')).toHaveAttribute('data-highlighted', '');
	await page.keyboard.press('ArrowDown');
	await expect(option(page, 'Has a value')).toHaveAttribute('data-highlighted', '');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/repairs\?tags=\.\.$/);
	await expect(option(page, 'No tags')).toHaveAttribute('aria-selected', 'false');
	await expect(option(page, 'Has a value')).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Escape');
	await expect(chip).toBeFocused();
	await expect(chip).toHaveText('Tags: has a value');
	await expect(rows(page).first()).toBeVisible();
	await page.reload();
	await expect(chip).toHaveText('Tags: has a value');
});

test('a slash leads from a filter to the search of the list, and a list from the search has the filters of its address', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const { settled } = await open(page, await start(few), {
		path: '/bookings?status=requested&end=past'
	});
	await settled();
	const removals = page.getByRole('button', { name: /^Remove the filter/ });
	await expect(removals).toHaveCount(2);
	await button(page, 'Status: Requested').focus();
	await page.keyboard.press('/');
	await expect(page.getByRole('searchbox', { name: 'Search bookings' })).toBeFocused();

	const goTo = async (title: string) => {
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.getByRole('combobox', { name: 'Search', exact: true })).toBeFocused();
		await page.keyboard.type(title);
		await expect(page.locator('[role=option][data-highlighted]')).toContainText(title);
		await page.keyboard.press('Enter');
	};
	await goTo('Bookings');
	await expect(page).toHaveURL(/\/bookings$/);
	await expect(removals).toHaveCount(0);
	await page.goBack();
	await expect(removals).toHaveCount(2);
	await button(page, 'Status: Requested').click();
	await expect(editor(page, 'Status')).toBeVisible();
	await goTo('Repairs');
	await expect(page).toHaveURL(/\/repairs$/);
	await expect(editor(page, 'Status')).toBeHidden();
	await expect(removals).toHaveCount(0);
});

test('two presses in the calendar choose the days from the first to the second', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: '/repairs?due=2027-01-04..2027-01-04' });
	await page.getByRole('button', { name: /^Due on: / }).click();
	const calendar = editor(page, 'Due on').getByRole('grid');
	await button(page, '11 Jan 2027').click();
	await button(page, '15 Jan 2027').click();
	await expect(page).toHaveURL(/due=2027-01-11\.\.2027-01-15$/);
	await expect(button(page, 'Due on: 11 to 15 Jan 2027')).toBeVisible();
	await expect(page.getByLabel('From')).toHaveValue('2027-01-11');

	await button(page, '15 Jan 2027').focus();
	for (const [key, day] of [
		['PageDown', '15 Feb 2027'],
		['End', '20 Feb 2027'],
		['ArrowDown', '27 Feb 2027'],
		['ArrowRight', '28 Feb 2027'],
		['ArrowRight', '1 Mar 2027']
	] as const) {
		await page.keyboard.press(key);
		await expect(calendar.getByRole('button', { name: day, exact: true })).toBeFocused();
	}
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/due=2027-02-22\.\.2027-03-01$/);
});

test('keys in the calendar faster than the page choose the days they reached', async ({
	page,
	start
}) => {
	const tasks = await holdTasks(page);
	await open(page, await start(few), { path: '/repairs?due=2027-01-04..2027-01-04' });
	await page.getByRole('button', { name: /^Due on: / }).click();
	await expect(page.getByLabel('From')).toHaveValue('2027-01-04');
	await button(page, '4 Jan 2027').focus();
	await tasks.fromNow();
	for (const key of ['ArrowDown', 'ArrowRight', 'Enter', 'ArrowDown', 'ArrowDown', 'Enter'])
		await page.keyboard.press(key);
	await tasks.release();
	await expect(page).toHaveURL(/due=2027-01-12\.\.2027-01-26$/);
	await expect(button(page, '26 Jan 2027')).toBeFocused();
});

test('from six filters on, four stand in the line and a press shows the others', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const [{ roomId, personId, teamId }] = few.bookings as [(typeof few.bookings)[number]];
	const path = `/bookings?status=requested&roomId=${roomId}&personId=${personId}&end=past&reason=a&teamId=${teamId}`;
	await open(page, await start(few), { path });
	const removals = page.getByRole('button', { name: /^Remove the filter/ });
	await expect(removals).toHaveCount(4);
	await button(page, '2 more').press('Enter');
	await expect(removals).toHaveCount(6);
	await button(page, 'Clear all').press('Enter');
	await expect(page).toHaveURL(/\/bookings$/);
	await expect(filter(page)).toBeFocused();
});

test('on a phone the editor is a drawer with targets of 40 px, and the chips scroll sideways', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const path = '/bookings?status=requested&status=confirmed&end=past';
	await open(page, await start(few), { path });
	const chip = button(page, 'Status: Requested or Confirmed');
	await expect(chip).toBeVisible();
	const line = page.getByRole('group', { name: 'Filters' });
	const { scrolls, wide } = await line.evaluate((element) => ({
		scrolls: element.scrollWidth > element.clientWidth,
		wide: document.documentElement.scrollWidth - innerWidth
	}));
	expect(scrolls).toBe(true);
	expect(wide).toBe(0);

	await chip.click();
	const drawer = editor(page, 'Status');
	await expect(drawer).toBeVisible();
	await expect(drawer.getByRole('heading', { name: 'Status' })).toBeVisible();
	const small = () =>
		page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'[aria-label=Filters] button, [role=dialog] button, [role=dialog] [role=option]'
				)
			]
				.filter((element) => element.checkVisibility())
				.map((element) => ({
					text: element.textContent,
					height: element.offsetHeight
				}))
				.filter(({ height }) => height < 40)
		);
	expect(await small()).toEqual([]);
	await option(page, 'Declined').click();
	await expect(page).toHaveURL(/status=declined/);
	await drawer.getByRole('button', { name: /^Show \d+ bookings$/ }).click();
	await expect(drawer).toBeHidden();
	await page.getByRole('button', { name: /^End: / }).click();
	await expect(editor(page, 'End')).toBeVisible();
	expect(await small()).toEqual([]);
	await editor(page, 'End').getByRole('button', { name: 'Remove' }).click();
	await expect(page).not.toHaveURL(/end=/);
	await expect(filter(page)).toBeFocused();
});

test('the editors and the calendar arrive with the first press that needs them', async ({
	page,
	start
}) => {
	const loaded: string[] = [];
	page.on('response', async (response) => {
		if (response.url().endsWith('.js')) loaded.push(await response.text().catch(() => ''));
	});
	const has = (text: string) => loaded.some((code) => code.includes(text));
	const { settled } = await open(page, await start(few), { path: '/repairs' });
	await settled();
	const [menu, calendar] = ['No filter has this name.', 'The month before'];
	expect([has(menu), has(calendar)]).toEqual([false, false]);
	await filter(page).click();
	await option(page, 'Due on').click();
	await expect(editor(page, 'Due on').getByRole('grid')).toBeVisible();
	await expect.poll(() => [has(menu), has(calendar)]).toEqual([true, true]);
});

for (const { name, path, chips = 0 } of [
	{ name: 'a list with chips', path: '/repairs?internal=false&cost=..1000', chips: 2 },
	{ name: 'a lens with a help text and a chip', path: '/overdue?cost=..100000', chips: 1 },
	{ name: 'a list with one line above it', path: '/bookings' }
])
	test(`the line below the table of ${name} is in sight at 1200 x 720`, async ({ page, start }) => {
		await page.setViewportSize({ width: 1200, height: 720 });
		const late = set.repairs.slice(0, 40).map((repair) => ({
			...repair,
			due: '2026-12-01',
			cost: 20,
			internal: false,
			archived: false
		}));
		await open(page, await start({ ...few, repairs: late }), { path });
		await expect(rows(page)).toHaveCount(25);
		await expect(page.getByRole('button', { name: /^Remove the filter/ })).toHaveCount(chips);
		const size = page.getByRole('combobox', { name: 'Rows per page' });
		await expect(size).toBeInViewport({ ratio: 1 });
		const content = page.locator('[data-slot=content]');
		expect(await content.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0);
		const table = page.locator('main table').locator('..');
		expect(await table.evaluate((node) => node.clientHeight)).toBeGreaterThan(200);
	});

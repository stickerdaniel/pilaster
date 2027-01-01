import { expect, type Locator, type Page } from '@playwright/test';
import { firstFocus, open, set, test } from './demo.ts';

const [first] = set.parts as [(typeof set.parts)[number]];
const full = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [],
	parts: Array.from({ length: 60 }, (_, index) => ({
		...first,
		id: `part-${index}`,
		name: `Part ${String(index).padStart(2, '0')}`,
		price: 5,
		internal: true
	}))
};

test.use({ contextOptions: { reducedMotion: 'reduce' } });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const message = (page: Page) => page.locator('[data-slot=toast]');
const boxOf = async (target: Locator) => {
	const box = await target.boundingBox();
	if (!box) throw new Error('nothing is shown there');
	return box;
};
const isApart = async (one: Locator, other: Locator) => {
	const [a, b] = [await boxOf(one), await boxOf(other)];
	return (
		a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
	);
};

for (const [width, height] of [
	[1440, 900],
	[1920, 1080],
	[1440, 800],
	[1280, 720],
	[1024, 768]
] as const)
	test(`a message leaves the pager of a full list free at ${width} x ${height}`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		await open(page, await start(full), { path: '/parts' });
		await button(page, 'Actions for Part 00').click();
		await page.getByRole('menuitem', { name: 'Show to everybody' }).click();
		await expect(message(page)).toHaveText('Part 00 is shown to everybody');
		await expect(message(page)).toBeInViewport({ ratio: 1 });
		for (const name of ['Go to next page', 'Go to last page'])
			expect(await isApart(message(page), button(page, name))).toBe(true);
		await button(page, 'Go to next page').click();
		await expect(page).toHaveURL(/\/parts\?.+/);
	});

for (const [width, height] of [
	[1440, 900],
	[1440, 720],
	[1920, 1080],
	[1280, 800]
] as const)
	test(`a message leaves the buttons of an open form free at ${width} x ${height}`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		await open(page, await start(full), { path: '/parts/new' });
		await firstFocus(page);
		await page.getByRole('checkbox', { name: 'Create another' }).click();
		await page.getByLabel('Name').fill('Washer');
		await button(page, 'Create part').click();
		await expect(message(page)).toHaveText('Washer created');
		await expect(page.getByLabel('Name')).toBeFocused();
		for (const name of ['Cancel', 'Create part'])
			expect(await isApart(message(page), button(page, name))).toBe(true);
	});

const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };

const removeWithMessage = async (page: Page) => {
	await button(page, 'Actions for BK-3').click();
	await page.getByRole('menuitem', { name: 'Remove' }).click();
	await button(page, 'Remove booking').click();
	await expect(message(page)).toHaveText('BK-3 removed');
	await page.evaluate(() => window.dispatchEvent(new Event('blur')));
	await expect(page.getByRole('dialog', { name: 'Remove BK-3' })).toHaveCount(0);
};

const isOnTop = (target: Locator, x: number, y: number) =>
	target.evaluate((element, [x, y]) => element.contains(document.elementFromPoint(x, y)), [
		x,
		y
	] as const);

const reachedInPlaceOf = async (cover: Locator, targets: Locator) => {
	const covered = await boxOf(cover);
	const [left, top] = [covered.x, covered.y];
	const [right, bottom] = [left + covered.width, top + covered.height];
	for (const target of await targets.all()) {
		const { x, y, width, height } = await boxOf(target);
		const [from, to] = [Math.max(left, x), Math.min(right, x + width)];
		const [above, below] = [Math.max(top, y), Math.min(bottom, y + height)];
		if (to - from < 8 || below - above < 8) continue;
		const [middle, center] = [(from + to) / 2, (above + below) / 2];
		if (await isOnTop(target, middle, center))
			return { x: middle, y: center, text: await target.innerText() };
	}
	return null;
};

const pressInPlaceOf = async (page: Page, cover: Locator, targets: Locator) => {
	await expect.poll(() => reachedInPlaceOf(cover, targets)).not.toBeNull();
	const reached = await reachedInPlaceOf(cover, targets);
	if (reached === null) throw new Error('nothing lies in the same place');
	await page.mouse.click(reached.x, reached.y);
	return reached.text;
};

const pressUnderMessage = (page: Page, targets: Locator) =>
	pressInPlaceOf(page, message(page), targets);

test('a person presses what a menu shows in the place of a message', async ({ page, start }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page, await start(few));
	await removeWithMessage(page);
	await button(page, 'Actions for BK-8').click();
	await pressUnderMessage(page, page.getByRole('menuitem', { name: 'Remove' }));
	await expect(button(page, 'Remove booking')).toBeVisible();
	await expect(message(page)).toBeVisible();
});

test('a person types and picks in a list that opens over a message', async ({ page, start }) => {
	await page.setViewportSize({ width: 800, height: 600 });
	await open(page, await start(few));
	await removeWithMessage(page);
	await button(page, 'New booking').click();
	const room = page.getByRole('combobox', { name: 'Room', exact: true });
	await room.click();
	await expect(page.getByRole('combobox', { name: 'Search room' })).toBeFocused();
	await pressUnderMessage(page, page.getByRole('option', { name: 'New room' }));
	await expect(page.getByRole('dialog', { name: 'New room' })).toBeVisible();
});

test('a person presses what a popover shows in the place of a message', async ({ page, start }) => {
	await page.setViewportSize({ width: 800, height: 600 });
	await open(page, await start(few));
	await removeWithMessage(page);
	await button(page, 'Columns').click();
	const columns = page.getByRole('dialog', { name: 'Columns' });
	await expect(columns).toBeInViewport({ ratio: 1 });
	const hidden = columns
		.locator('label')
		.filter({ has: page.getByRole('checkbox', { checked: false }) });
	const picked = await pressUnderMessage(page, hidden);
	await expect(columns.getByRole('checkbox', { name: picked, exact: true })).toBeChecked();
	await expect(message(page)).toBeVisible();
});

for (const [width, height] of [
	[390, 844],
	[844, 390]
] as const)
	test(`a message leaves a question free at ${width} x ${height}`, async ({ page, start }) => {
		await page.setViewportSize({ width, height });
		await open(page, await start(few));
		await removeWithMessage(page);
		await button(page, 'Actions for BK-8').click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		const question = page.getByRole('dialog', { name: 'Remove BK-8' });
		await expect(question).toBeInViewport({ ratio: 1 });
		await expect(message(page)).toBeInViewport({ ratio: 1 });
		expect(await isApart(message(page), question)).toBe(true);
		await message(page).click({ trial: true });
	});

const priced = set.repairs
	.filter(({ archived, cost }) => !archived && cost !== null)
	.slice(0, 8)
	.map((repair, index) => ({
		...repair,
		internal: false,
		cost: index < 3 ? null : repair.cost
	}));

const planOnAll = async (page: Page) => {
	const answer = Promise.withResolvers<void>();
	await page.route('**/api/', async (route) => {
		if (route.request().postData()?.includes('"tag":"PilasterPulse"')) await answer.promise;
		await route.fallback();
	});
	await page.getByRole('checkbox', { name: 'Select all rows' }).click();
	await button(page, 'Actions for 8 selected repairs').click();
	await page.getByRole('menuitem', { name: 'Plan 8 repairs' }).click();
	const question = page.getByRole('dialog', { name: 'Plan 8 repairs' });
	await question.getByLabel('Due on').fill('2027-03-01');
	await button(page, 'Plan 8 repairs').click();
	await expect(question).toHaveCount(0);
	const panel = page.getByRole('dialog', { name: 'Your actions' });
	return async () => {
		await expect(panel).toHaveCount(0);
		answer.resolve();
		await expect(panel).toBeVisible();
	};
};

const markFirst = (inside: Locator) =>
	inside.first().evaluate((element) => element.setAttribute('autofocus', ''));

test('a person goes on typing in a popover when a panel opens by itself', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const { settled } = await open(page, await start({ ...few, repairs: priced }), {
		path: '/repairs'
	});
	await settled();
	const openPanel = await planOnAll(page);
	await page.keyboard.press('f');
	await expect(page.getByRole('combobox', { name: 'Find a filter' })).toBeFocused();
	await page.keyboard.type('cost');
	await page.keyboard.press('Enter');
	const cost = page.getByRole('dialog', { name: 'Cost' });
	const most = cost.getByLabel('At most');
	await most.fill('12345');
	await most.press('ControlOrMeta+a');
	await markFirst(cost.getByRole('textbox'));
	await openPanel();
	await expect(most).toBeFocused();
	await page.keyboard.type('67');
	await expect(most).toHaveValue('67');
});

test('a person keeps their place in a long popover when a panel opens by itself', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 300 });
	const { settled } = await open(page, await start({ ...few, repairs: priced }), {
		path: '/repairs'
	});
	await settled();
	const openPanel = await planOnAll(page);
	await button(page, 'Columns').click();
	const columns = page.getByRole('dialog', { name: 'Columns' }).getByRole('checkbox');
	const last = columns.last();
	await last.focus();
	await expect(last).toBeInViewport({ ratio: 1 });
	await expect(columns.first()).not.toBeInViewport();
	const { y } = await boxOf(last);
	await markFirst(columns);
	await openPanel();
	await expect(last).toBeFocused();
	expect((await boxOf(last)).y).toBe(y);
});

test('a person reaches a list and a question that open over a panel', async ({ page, start }) => {
	await page.setViewportSize({ width: 1024, height: 500 });
	const { settled } = await open(page, await start({ ...few, repairs: priced }), {
		path: '/repairs'
	});
	await settled();
	const openPanel = await planOnAll(page);
	await openPanel();
	const panel = page.getByRole('dialog', { name: 'Your actions' });
	await button(page, 'Columns').click();
	const columns = page.getByRole('dialog', { name: 'Columns' });
	const hidden = columns
		.locator('label')
		.filter({ has: page.getByRole('checkbox', { checked: false }) });
	const picked = await pressInPlaceOf(page, panel, hidden);
	await expect(columns.getByRole('checkbox', { name: picked, exact: true })).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(columns).toHaveCount(0);
	await page
		.getByRole('button', { name: /^Actions for/ })
		.nth(3)
		.click();
	await page.getByRole('menuitem', { name: 'Plan repair' }).click();
	const due = page.getByRole('dialog', { name: /^Plan/ }).getByLabel('Due on');
	await expect(due).toBeInViewport({ ratio: 1 });
	await pressInPlaceOf(page, panel, due);
	await expect(due).toBeFocused();
	const drawn = () => due.screenshot({ animations: 'disabled' });
	const seen = await drawn();
	await panel.evaluate((element) => (element.style.visibility = 'hidden'));
	expect((await drawn()).equals(seen)).toBe(true);
});

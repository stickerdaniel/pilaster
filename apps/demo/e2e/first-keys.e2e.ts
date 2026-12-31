import { expect, type Locator, type Page } from '@playwright/test';
import { atNow, block, CALENDAR, drawnWeek } from './calendar.ts';
import { drawn, holdTasks, open, set, test, type Demo } from './demo.ts';

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const requested = set.bookings.find(({ status }) => status === 'requested')!;
const confirmed = set.bookings.find(({ status }) => status === 'confirmed')!;
const repairs = set.repairs
	.filter(({ archived, cost }) => !archived && cost !== null)
	.slice(0, 30)
	.map((repair) => ({ ...repair, internal: false }));
const few = { ...set, bookings: [requested, confirmed], repairs };

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
const dialog = (page: Page) => page.getByRole('dialog');
const menu = (page: Page) => page.getByRole('menu').filter({ visible: true });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const rowMenu = (page: Page) => button(page, `Actions for BK-${confirmed.id}`);

const holdsFocus = (popup: Locator) =>
	popup.evaluate((node) => node.contains(document.activeElement));
const isFocused = (node: Element | null) => {
	const { activeElement } = document;
	return node === activeElement || (!!node?.id && node.id === activeElement?.id);
};
const scrolled = (page: Page) =>
	page.evaluate(() =>
		[document.documentElement, ...document.querySelectorAll('main, main *')]
			.filter((node) => !node.closest('[role=dialog]'))
			.map(({ scrollTop, scrollLeft }) => `${scrollLeft} ${scrollTop}`)
			.filter((place) => place !== '0 0')
	);

interface Place {
	readonly what: string;
	readonly on: ReadonlyArray<typeof DESKTOP>;
	readonly path: string;
	readonly from: (page: Page) => Locator;
	readonly first?: (page: Page) => Promise<void>;
	readonly returnsTo?: (page: Page) => Locator;
	readonly popup?: (page: Page) => Locator;
	readonly booked?: typeof drawnWeek;
}

const planOnAll = async (page: Page) => {
	await expect(page.locator('tbody').getByRole('checkbox').first()).toBeVisible();
	await page.getByRole('checkbox', { name: 'Select all rows' }).click();
	await button(page, /^Actions for \d+ selected repairs$/).click();
	await page.getByRole('menuitem', { name: /^Plan / }).click();
	await dialog(page).getByLabel('Due on').fill('2027-03-01');
	await dialog(page)
		.getByRole('button', { name: /^Plan / })
		.press('Enter');
	await expect(dialog(page)).toHaveCount(0);
	await expect(button(page, /^Your actions/)).toBeVisible();
};

const bookAndLeave = async (page: Page) => {
	await button(page, 'New booking').click();
	await expect(dialog(page).locator(':focus')).toHaveCount(1);
	await drawn(page);
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
};

const PLACES: readonly Place[] = [
	{
		what: 'an action',
		on: [DESKTOP, PHONE],
		path: `/bookings/${requested.id}`,
		from: (page) => button(page, 'Decline')
	},
	{
		what: 'a form in a panel',
		on: [DESKTOP, PHONE],
		path: '/bookings',
		from: (page) => button(page, 'New booking')
	},
	{
		what: 'a form beside its record',
		on: [DESKTOP],
		path: `/bookings/${confirmed.id}`,
		from: (page) => button(page, 'Edit')
	},
	{
		what: 'a form on a page',
		on: [DESKTOP],
		path: `/rooms/${set.rooms[0]?.id}`,
		from: (page) => button(page, 'Edit')
	},
	{
		what: 'a form from the menu of a row',
		on: [DESKTOP, PHONE],
		path: '/bookings',
		first: async (page) => {
			await rowMenu(page).focus();
			await page.keyboard.press('Enter');
		},
		from: (page) => item(page, 'Edit'),
		returnsTo: rowMenu
	},
	{
		what: 'the columns',
		on: [DESKTOP, PHONE],
		path: '/repairs',
		from: (page) => button(page, 'Columns')
	},
	{
		what: 'the filters',
		on: [DESKTOP, PHONE],
		path: '/bookings',
		from: (page) => button(page, 'Filter')
	},
	{
		what: 'the runs',
		on: [DESKTOP, PHONE],
		path: '/repairs',
		first: planOnAll,
		from: (page) => button(page, /^Your actions/)
	},
	{
		what: 'an entry of the calendar',
		on: [DESKTOP, PHONE],
		path: CALENDAR,
		booked: drawnWeek,
		from: (page) => block(page, /^Client visit, Loft/)
	},
	{
		what: 'the small form of the calendar',
		on: [DESKTOP, PHONE],
		path: CALENDAR,
		booked: drawnWeek,
		first: bookAndLeave,
		from: (page) => button(page, 'New booking'),
		returnsTo: (page) => page.getByRole('region', { name: /^Calendar, / })
	},
	{
		what: 'the sidebar',
		on: [PHONE],
		path: '/rooms',
		from: (page) => button(page, 'Open sidebar')
	},
	{
		what: 'the menu of the account in the sidebar',
		on: [PHONE],
		path: '/rooms',
		first: async (page) => {
			await button(page, 'Open sidebar').focus();
			await page.keyboard.press('Enter');
			await expect(dialog(page).locator(':focus')).toHaveCount(1);
		},
		from: (page) => dialog(page).getByRole('button', { name: /Office$/ }),
		popup: menu
	}
];

test.use({ timezoneId: 'Europe/Berlin' });

const start = async (page: Page, demo: Demo, path: string, shape?: 'dialog') => {
	const tasks = await holdTasks(page);
	const { settled } = await open(page, demo, { path, shape });
	return { tasks, settled };
};

for (const { what, on, path, first, from, returnsTo = from, popup = dialog, booked } of PLACES)
	for (const viewport of on)
		test(`a key right after ${what} opens reaches it at ${viewport.width} px`, async ({
			page,
			start: serve
		}) => {
			await page.setViewportSize(viewport);
			if (booked) await atNow(page);
			const { tasks } = await start(page, await serve(booked ?? few), path);
			await expect(first ? page.locator('main h1') : from(page)).toBeVisible();
			await first?.(page);
			await from(page).focus();
			await drawn(page);
			const before = await scrolled(page);
			await tasks.fromNextPopup();
			await page.keyboard.press('Enter');
			await expect(popup(page)).toBeVisible();
			expect(await holdsFocus(popup(page))).toBe(true);
			expect(await scrolled(page)).toEqual(before);
			const focused = await page.evaluateHandle(() => document.activeElement);
			await tasks.release();
			await drawn(page);
			expect(await focused.evaluate(isFocused)).toBe(true);
			await page.keyboard.press('Escape');
			await expect(popup(page)).toHaveCount(0);
			await expect(returnsTo(page)).toBeFocused();
		});

for (const viewport of [DESKTOP, PHONE]) {
	test(`a text typed right after an action opens is whole at ${viewport.width} px`, async ({
		page,
		start: serve
	}) => {
		await page.setViewportSize(viewport);
		const { tasks } = await start(page, await serve(few), `/bookings/${requested.id}`);
		await button(page, 'Decline').focus();
		await tasks.fromNextPopup();
		await page.keyboard.press('Enter');
		await expect(dialog(page)).toBeVisible();
		await page.keyboard.type('The heating');
		await tasks.release();
		await page.keyboard.type(' is broken.');
		await expect(page.getByLabel('Reason')).toHaveValue('The heating is broken.');
	});
}

test('a key reaches the sidebar that opens while the page still loads', async ({
	page,
	start: serve
}) => {
	await page.setViewportSize(PHONE);
	const tasks = await holdTasks(page, '[aria-label="Open sidebar"]');
	await open(page, await serve(few), { path: '/rooms' });
	await button(page, 'Open sidebar').focus();
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeVisible();
	expect(await holdsFocus(dialog(page))).toBe(true);
	await tasks.release();
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(button(page, 'Open sidebar')).toBeFocused();
});

test('Escape leads back to the runs while the list lets go of its selection', async ({
	page,
	start: serve
}) => {
	await page.setViewportSize(PHONE);
	await open(page, await serve(few), { path: '/repairs' });
	await expect(page.locator('tbody').getByRole('checkbox').first()).toBeVisible();
	const list = Promise.withResolvers<void>();
	await page.route('**/api/', async (route) => {
		if (/"tag":"(PilasterRunAnswer|RepairPage)"/.test(route.request().postData() ?? ''))
			await list.promise;
		return route.continue();
	});
	await planOnAll(page);
	const selected = page.getByRole('button', { name: /^Actions for \d+ selected repairs$/ });
	await button(page, /^Your actions/).focus();
	await page.keyboard.press('Enter');
	await expect(dialog(page).locator(':focus')).toHaveCount(1);
	await expect(selected).toHaveCount(1);
	const frames = await page.evaluateHandle(() => {
		const frame = window.requestAnimationFrame.bind(window);
		const held: FrameRequestCallback[] = [];
		window.requestAnimationFrame = (run) => held.push(run);
		return () => {
			window.requestAnimationFrame = frame;
			for (const run of held) frame(run);
		};
	});
	await page.keyboard.press('Escape');
	await expect(page.locator('[role=dialog][inert]')).toHaveCount(1);
	list.resolve();
	await expect(selected).toHaveCount(0);
	await frames.evaluate((release) => release());
	await expect(dialog(page)).toHaveCount(0);
	await expect(button(page, /^Your actions/)).toBeFocused();
});

const AWAY: ReadonlyArray<readonly [string, (row: Locator) => Promise<void>]> = [
	[
		'before the table has moved to its button',
		(row) =>
			row.evaluate((node: HTMLElement) => {
				node.focus();
				node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
			})
	],
	[
		'after the table was scrolled away from its button',
		async (row) => {
			await row.focus();
			await drawn(row.page());
			await row
				.page()
				.locator('[data-scroll=table]')
				.evaluate((table) => table.scrollTo({ left: 0 }));
			await row.page().keyboard.press('Control');
			await drawn(row.page());
			await expect(row).not.toBeInViewport();
			await row.page().keyboard.press('Enter');
		}
	]
];

for (const [when, opens] of AWAY)
	test(`the menu of a row that a key opens ${when} stands beside the button, and the page stays`, async ({
		page,
		start: serve
	}) => {
		await page.setViewportSize(PHONE);
		await start(page, await serve(few), '/bookings');
		await expect(rowMenu(page)).toBeVisible();
		await opens(rowMenu(page));
		await expect(menu(page).locator(':focus')).toHaveCount(1);
		await drawn(page);
		await expect(menu(page)).toBeInViewport({ ratio: 1 });
		await expect(rowMenu(page)).toBeInViewport();
		await expect(page.locator('main h1')).toBeInViewport();
	});

test('an entry of the calendar that is half in sight stays there when a key opens it', async ({
	page,
	start: serve
}) => {
	await page.setViewportSize(PHONE);
	await atNow(page);
	await start(page, await serve(drawnWeek), CALENDAR);
	const entry = block(page, /^Client visit, Loft/);
	await entry.focus();
	await drawn(page);
	await entry.evaluate((node) => node.closest('[data-scroll=calendar]')?.scrollTo({ left: 0 }));
	await expect(entry).toBeInViewport();
	await expect(entry).not.toBeInViewport({ ratio: 1 });
	const before = await scrolled(page);
	await page.keyboard.press('Enter');
	await expect(dialog(page).locator(':focus')).toHaveCount(1);
	await drawn(page);
	expect(await scrolled(page)).toEqual(before);
});

for (const device of ['phone', 'laptop'])
	test(`a finger that opens the sidebar on a ${device} moves no focus into its links`, async ({
		browser,
		start: serve
	}) => {
		const context = await browser.newContext({
			viewport: PHONE,
			hasTouch: true,
			isMobile: device === 'phone'
		});
		const page = await context.newPage();
		if (device === 'laptop')
			await page.addInitScript(() => {
				const { matchMedia } = window;
				window.matchMedia = (query) =>
					matchMedia.call(window, query.includes('pointer:coarse') ? 'not all' : query);
			});
		const { tasks } = await start(page, await serve(few), '/rooms');
		const links = dialog(page).locator('a:focus, button:focus');
		await expect(button(page, 'Open sidebar')).toBeVisible();
		await tasks.fromNextPopup();
		await button(page, 'Open sidebar').tap();
		await expect(dialog(page)).toBeVisible();
		await expect(links).toHaveCount(0);
		await tasks.release();
		await expect(dialog(page)).toBeFocused();
		await expect(links).toHaveCount(0);
		await page.unrouteAll({ behavior: 'ignoreErrors' });
		await context.close();
	});

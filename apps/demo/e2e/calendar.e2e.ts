import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { atNow, block, bookedSet, CALENDAR, drawnRooms, drawnWeek, hourOn } from './calendar.ts';
import { account, dialogIn, open, returnToTab, set, standsStill, test, visit } from './demo.ts';
import { stall } from './stall.ts';

test.use({ timezoneId: 'Europe/Berlin', viewport: { width: 1440, height: 900 } });

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: typeof name === 'string' });
const region = (page: Page) => page.getByRole('region', { name: /^Calendar, / });
const heading = (page: Page) =>
	page.getByRole('main').getByRole('heading', { level: 1, includeHidden: true });
const card = (page: Page, name: string) => page.getByRole('dialog', { name });
const side = (page: Page) => page.getByRole('complementary', { name: 'Month and rooms' });
const small = (page: Page) => page.getByRole('main').getByRole('grid');
const tick = (page: Page, name: string) => page.getByRole('checkbox', { name });
const hour = (page: Page, name: string) => region(page).getByText(name, { exact: true });

const boxOf = async (part: Locator) => {
	const box = await part.boundingBox();
	if (!box) throw new Error('not on the page');
	return box;
};

const start = async (page: Page, demo: Parameters<typeof open>[1], path = CALENDAR) => {
	await atNow(page);
	await open(page, demo, { path });
	await expect(page).toHaveURL(/[?]view=/);
	await expect(heading(page)).toBeVisible();
};

test('the grid starts in the morning, an hour has 48 px and the days share the free width', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await expect(visitOf).toBeVisible();
	const [box, eight, nine, column, talk] = await Promise.all(
		[
			page.locator('[data-slot=calendar-grid]'),
			hour(page, '8 AM'),
			hour(page, '9 AM'),
			side(page),
			visitOf
		].map(boxOf)
	);
	if (!box || !eight || !nine || !column || !talk) throw new Error('not on the page');
	expect(nine.y - eight.y).toBeCloseTo(48, 1);
	expect(eight.y + eight.height / 2 - box.y).toBeCloseTo(104, 0);
	expect(talk.height).toBe(119);
	expect(box.x - (column.x + column.width)).toBe(20);
	const widths = await region(page)
		.getByRole('button', { name: /^Open \w+day/ })
		.evaluateAll((days) => days.map((day) => day.getBoundingClientRect().width));
	expect(widths).toHaveLength(7);
	expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.1);
	expect(await region(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);

	await button(page, 'Toggle sidebar').click();
	await expect.poll(async () => (await boxOf(region(page))).width).toBeGreaterThan(box.width + 230);
	expect(await region(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
});

test('a word that is wider than its block ends at the edge of the block', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	const talk = block(page, /^Interviews, .+, Quiet Room, Monday/);
	await expect(talk).toBeVisible();
	const { inner, outer, lines } = await talk.evaluate((node) => {
		const [title] = node.children;
		const range = document.createRange();
		if (title) range.selectNodeContents(title);
		const rects = [...range.getClientRects()];
		return {
			lines: new Set(rects.map(({ top }) => Math.round(top))).size,
			inner: Math.max(...rects.map(({ right }) => right)),
			outer: node.getBoundingClientRect().right
		};
	});
	expect(lines).toBe(1);
	expect(inner).toBeGreaterThan(outer);
	await expect(talk).toHaveCSS('overflow', 'hidden');
});

test('the keyboard reaches each booking, opens its card and comes back', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	const reached = new Set<string>();
	const focused = () =>
		page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
	const focusedId = () => page.evaluate(() => document.activeElement?.id ?? '');
	const first = block(page, /^Stocktaking/);
	await expect(first).toBeVisible();
	await region(page).focus();
	await page.keyboard.press('Tab');
	while (!(await focused()).includes(', ') || (await focused()).startsWith('Open'))
		await page.keyboard.press('Tab');
	const count = await page.locator('[data-slot=calendar-entry]').count();
	const press = async (key: string) => {
		const before = await focusedId();
		await page.keyboard.press(key);
		return page
			.waitForFunction((id) => document.activeElement?.id !== id, before, { timeout: 1000 })
			.then(
				() => true,
				() => false
			);
	};
	while (await press('ArrowUp'));
	do reached.add(await focusedId());
	while (await press('ArrowDown'));
	expect(reached.size).toBe(count);

	const label = await focused();
	await page.keyboard.press('Enter');
	const opened = card(page, label.split(',')[0] ?? '');
	await expect(opened).toBeVisible();
	await expect(opened.locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(opened).toHaveCount(0);
	await expect.poll(focused).toBe(label);
});

test('single letters move through the time and the views, and a field keeps its letters', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	await expect(heading(page)).toHaveText('Dec 2026 – Jan 2027');
	await page.keyboard.press('d');
	await expect(heading(page)).toHaveText('Mon, Dec 28, 2026');
	await page.keyboard.press('j');
	await expect(heading(page)).toHaveText('Tue, Dec 29, 2026');
	await page.keyboard.press('p');
	await page.keyboard.press('k');
	await expect(heading(page)).toHaveText('Sun, Dec 27, 2026');
	await page.keyboard.press('t');
	await expect(heading(page)).toHaveText('Mon, Dec 28, 2026');
	await page.keyboard.press('3');
	await expect(heading(page)).toHaveText('December 2026');
	await page.keyboard.press('n');
	await expect(heading(page)).toHaveText('January 2027');
	await page.keyboard.press('g');
	await expect(small(page).locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(region(page)).toBeFocused();
	await page.goBack();
	await expect(heading(page)).toHaveText('December 2026');

	await page.keyboard.press('/');
	await page.getByRole('dialog', { name: 'Search' }).getByRole('combobox').fill('');
	await page.keyboard.type('dj');
	await page.keyboard.press('Escape');
	await expect(heading(page)).toHaveText('December 2026');
});

test('a person who goes to the next month and at once into the small month stays there', async ({
	page,
	start: serve
}) => {
	await stall(page, 300);
	await start(page, await serve(drawnWeek));
	await page.keyboard.press('3');
	await expect(heading(page)).toHaveText('December 2026');
	await page.keyboard.press('n');
	await small(page).getByRole('button', { name: 'January 28, 2027' }).waitFor();
	await page.keyboard.press('g');
	await expect(small(page).locator(':focus')).toHaveCount(1);
	await page.keyboard.press('ArrowRight');
	await expect(small(page).getByRole('button', { name: 'January 29, 2027' })).toBeFocused();
});

test('the switch turns the keys with one letter off on each page, also after a reload', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const keys = card(page, 'Keys');
	const openKeys = async () => {
		await account(page).click();
		await page.getByRole('menuitem', { name: 'Keys' }).click();
		await expect(keys).toBeVisible();
	};
	await page.keyboard.press('?');
	await expect(keys).toContainText('In a calendar');
	const toggle = keys.getByRole('switch', { name: 'Keys with one letter' });
	await expect(toggle).toBeChecked();
	await toggle.click();
	await expect(toggle).not.toBeChecked();
	await page.keyboard.press('Escape');
	await expect(keys).toHaveCount(0);

	const deaf = async () => {
		for (const key of ['?', '/', 'd', 'm', 'f', 'c']) await page.keyboard.press(key);
		await expect(dialogIn(page)).toHaveCount(0);
		await expect(page.getByRole('searchbox').and(page.locator(':focus'))).toHaveCount(0);
	};
	await deaf();
	await expect(heading(page)).toHaveText('Dec 2026 – Jan 2027');
	await page.reload();
	await expect(block(page, /^Client visit, .+, Loft/)).toBeVisible();
	await deaf();
	await expect(heading(page)).toHaveText('Dec 2026 – Jan 2027');
	await visit(page, '/rooms');
	await expect(heading(page)).toHaveText('Rooms');
	await deaf();
	const filter = page.getByRole('button', { name: 'Filter', exact: true });
	await expect(filter).toHaveText('Filter');
	await page.evaluate(
		() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
	);
	await expect(filter).toHaveAttribute('aria-expanded', 'false');

	await openKeys();
	await toggle.click();
	await page.keyboard.press('Escape');
	await expect(keys).toHaveCount(0);
	await expect(filter).toHaveText('FilterF');
	await page.keyboard.press('f');
	await expect(page.getByRole('combobox', { name: 'Find a filter' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(filter).toBeFocused();
	await page.keyboard.press('/');
	await expect(page.getByRole('searchbox', { name: 'Search rooms' })).toBeFocused();
});

test('the hour stays from the week to the day, and Back brings the week with its place', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	await expect(block(page, /^Client visit, .+, Loft/)).toBeVisible();
	const top = () => region(page).evaluate((node) => node.scrollTop);
	await region(page).evaluate((node) => (node.scrollTop = 250));
	await page.getByRole('tab', { name: 'Day' }).click();
	await expect(heading(page)).toHaveText('Mon, Dec 28, 2026');
	expect(await top()).toBe(250);
	await button(page, 'Next day').click();
	expect(await top()).toBe(250);
	await block(page, /^Tool training/).click();
	await card(page, 'Tool training').getByRole('link', { name: 'Open' }).click();
	await expect(heading(page)).not.toHaveText('Tue, Dec 29, 2026');
	await page.goBack();
	await expect(heading(page)).toHaveText('Tue, Dec 29, 2026');
	await expect.poll(top).toBe(250);
});

test('the card stands beside its booking, hides with it, and an action in it changes the week', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	const talk = block(page, /^Laser cutting/);
	await talk.click();
	const opened = card(page, 'Laser cutting');
	await expect(opened).toContainText('Wed, Dec 30, 6 – 7:30pm');
	await expect(opened).toContainText('Workshop10 seats');
	await standsStill(page);
	const [place, beside] = await Promise.all([boxOf(talk), boxOf(opened)]);
	expect(beside.width).toBe(336);
	expect(beside.x - (place.x + place.width)).toBeCloseTo(8, 0);
	await region(page).evaluate((node) => (node.scrollTop = 0));
	await expect(opened).toBeHidden();
	await region(page).evaluate((node) => (node.scrollTop = 500));
	await expect(opened).toBeVisible();

	await opened.getByRole('button', { name: 'Cancel booking' }).click();
	const asks = page.getByRole('dialog', { name: /^Cancel BK-/ });
	await asks.getByRole('button', { name: 'Cancel booking' }).click();
	await expect(talk).toHaveCount(0);
	await expect(opened).toHaveCount(0);
	await expect(asks).toHaveCount(0);
	await expect(page.locator('body')).not.toBeFocused();

	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.click();
	await card(page, 'Client visit').getByRole('button', { name: 'Edit' }).click();
	const form = page.getByRole('dialog', { name: /Client visit|Edit/ });
	await expect(form).toBeVisible();
	await page.keyboard.press('j');
	await expect(heading(page)).toHaveText('Dec 2026 – Jan 2027');
	await page.keyboard.press('Escape');
	await expect(form).toHaveCount(0);
	await expect(visitOf).toBeFocused();
});

test('the card of a booking that another person moves away closes, and the keys go on in the grid', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const talk = block(page, /^Laser cutting/);
	await talk.click();
	const opened = card(page, 'Laser cutting');
	await expect(opened).toBeVisible();
	const { id, roomId } = drawnWeek.bookings.find(
		({ reason, start }) => reason === 'Laser cutting' && start === hourOn(2, 18)
	) as (typeof drawnWeek.bookings)[number];
	await Effect.runPromise(
		demo.client.ChangeBooking({
			bookingId: id,
			roomId,
			revision: 1,
			changes: { start: hourOn(9, 18), end: hourOn(9, 19) }
		})
	);
	await returnToTab(page);
	await expect(talk).toHaveCount(0);
	await expect(opened).toHaveCount(0);
	await expect(region(page)).toBeFocused();
});

test('the focus goes from an open card to the heading when the server refuses the calendar', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	await block(page, /^Laser cutting/).click();
	await expect(card(page, 'Laser cutting').locator(':focus')).toHaveCount(1);
	const porter = drawnWeek.persons.find(({ role }) => role === 'porter')?.id;
	await page.route(`${demo.url}/api/`, (route) => {
		const asked = route.request().postData() ?? '';
		return asked.includes('"tag":"PilasterPulse"')
			? route.fallback()
			: route.continue({ postData: asked.replace(/"1:[^"]+"/, `"${porter}:now"`) });
	});
	await returnToTab(page);
	await expect(page.getByText('You do not have the right to see bookings.')).toBeVisible();
	await expect(page.locator('[data-slot=calendar-entry], [role=dialog]')).toHaveCount(0);
	await expect(heading(page)).toBeFocused();
});

test('a day with more than it can show opens from the month', async ({ page, start: serve }) => {
	await start(page, await serve(drawnWeek), `${CALENDAR}?view=month&day=2026-12-28`);
	await expect(block(page, /^Stocktaking, .+, Workshop/)).toHaveCount(1);
	await button(page, 'Open Tuesday, December 29, 4 more').click();
	await expect(heading(page)).toHaveText('Tue, Dec 29, 2026');
	await expect(page.locator('[data-slot=calendar-entry]')).toHaveCount(7);
	await page.goBack();
	await expect(heading(page)).toHaveText('December 2026');
});

test('35 rooms scroll beside the hours, and the head stays', async ({ page, start: serve }) => {
	const rooms = Array.from({ length: 35 }, (_, index) => ({
		...(drawnRooms[0] ?? set.rooms[0]!),
		id: String(index + 1),
		name: `Room ${String(index + 1).padStart(2, '0')}`
	}));
	const booked = [{ id: '1', start: hourOn(0, 9), end: hourOn(0, 10), roomId: '35' }];
	await start(page, await serve(bookedSet(booked, rooms)), `${CALENDAR}?view=day&day=2026-12-28`);
	const last = region(page).getByText('Room 35', { exact: true });
	await expect(last).toBeVisible();
	const before = await boxOf(hour(page, '10 AM'));
	const width = await last.evaluate(
		(node) => node.parentElement?.parentElement?.getBoundingClientRect().width
	);
	expect(width).toBeGreaterThanOrEqual(132);
	await region(page).evaluate((node) => node.scrollTo(node.scrollWidth, 500));
	const after = await boxOf(hour(page, '10 AM'));
	expect(after.x).toBe(before.x);
	const [grid, head] = await Promise.all([boxOf(region(page)), boxOf(last)]);
	expect(head.y).toBeGreaterThan(grid.y);
	expect(head.x + head.width).toBeLessThan(grid.x + grid.width);
	const find = side(page).getByRole('searchbox', { name: 'Find a room' });
	await find.fill('room 07');
	await expect(side(page).getByRole('checkbox')).toHaveCount(1);
});

for (const [width, menu, stands] of [
	[1280, 'open', true],
	[1024, 'closed', true],
	[1024, 'open', false]
] as const)
	test.describe(`at ${width} px with the menu ${menu}`, () => {
		test.use({ viewport: { width, height: 800 } });
		test(`the month and the rooms ${stands ? 'stand beside the grid' : 'are behind a button'}`, async ({
			page,
			start: serve
		}) => {
			await start(page, await serve(drawnWeek));
			if (menu === 'closed') await button(page, 'Toggle sidebar').click();
			const opener = button(page, 'Month and rooms');
			if (stands) {
				await expect(side(page)).toBeVisible();
				await expect(opener).toHaveCount(0);
				return;
			}
			await expect(side(page)).toHaveCount(0);
			await opener.click();
			const opened = card(page, 'Month and rooms');
			await tick(page, 'Loft').click();
			await expect(block(page, /^Client visit/)).toHaveCount(0);
			await expect(opened).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(opened).toHaveCount(0);
			await expect(opener).toBeFocused();
			await page.keyboard.press('g');
			await expect(opened.getByRole('grid').locator(':focus')).toHaveCount(1);
		});
	});

test.describe('at 390 px', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('the week is a day whose rooms scroll, and the address keeps the week', async ({
		page,
		start: serve
	}) => {
		await start(page, await serve(drawnWeek), `${CALENDAR}?view=week&day=2026-12-28`);
		await expect(heading(page)).toHaveText('Mon, Dec 28');
		const talk = block(page, /^Week planning/);
		await expect(talk).toBeVisible();
		expect(new URL(page.url()).searchParams.get('view')).toBe('week');
		await expect(page.getByRole('tab')).toHaveCount(0);
		for (const name of ['Month and rooms', 'Today', 'Previous day', 'Next day'])
			expect((await boxOf(button(page, name))).height).toBe(40);
		const [ten, nine] = await Promise.all([boxOf(hour(page, '10 AM')), boxOf(hour(page, '9 AM'))]);
		expect(ten.y - nine.y).toBeCloseTo(48, 1);
		expect(
			await region(page).evaluate((node) => node.scrollWidth - node.clientWidth)
		).toBeGreaterThan(300);
		await talk.tap();
		const opened = card(page, 'Week planning');
		await expect(opened).toContainText('Mon, Dec 28, 9:30 – 11am');
		await expect.poll(async () => (await boxOf(opened)).width).toBe(390);
		await standsStill(page);
		await opened.getByRole('button', { name: 'Close' }).tap();
		await expect(opened).toHaveCount(0);

		await button(page, 'Month and rooms').tap();
		const rooms = card(page, 'Month and rooms');
		await expect(rooms).toBeVisible();
		await standsStill(page);
		await rooms.getByRole('gridcell', { name: /29/ }).last().tap();
		await expect(rooms).toHaveCount(0);
		await expect(heading(page)).toHaveText('Tue, Dec 29');
		await page.getByRole('combobox', { name: 'View' }).tap();
		await page.getByRole('option', { name: 'Month' }).tap();
		await expect(heading(page)).toHaveText('December 2026');
		for (const day of ['Saturday, January 2', 'Sunday, January 3'])
			await expect(button(page, new RegExp(`^Open ${day}`))).toContainText('Stocktaking');
	});

	test('the word about missing bookings stays whole beside the rooms', async ({
		page,
		start: serve
	}) => {
		const many = Array.from({ length: 1050 }, (_, index) => ({
			id: String(index + 1),
			start: hourOn(index % 7, 7 + (Math.floor(index / 7) % 12)),
			end: hourOn(index % 7, 8 + (Math.floor(index / 7) % 12)),
			roomId: String((index % 6) + 1)
		}));
		await start(page, await serve(bookedSet(many, drawnRooms)));
		const notice = page.getByText(/^Too many bookings for this day.* to see each of them\.$/);
		await expect(notice).toBeVisible();
		for (const left of [0, 300]) {
			await region(page).evaluate((node, to) => node.scrollTo({ left: to }), left);
			await expect.poll(() => region(page).evaluate((node) => node.scrollLeft)).toBe(left);
			const [grid, text] = await Promise.all([boxOf(region(page)), boxOf(notice)]);
			expect(text.x).toBeGreaterThanOrEqual(grid.x);
			expect(text.x + text.width).toBeLessThanOrEqual(grid.x + grid.width);
		}
	});
});

import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { holdTasks, manifest, open, returnToTab, set, tabTo, test, three } from './demo.ts';

const LONG_NAME = 'Theodora Wilhelmina Vandersteen-Okonkwo';

const rows = (page: Page) => page.locator('tbody tr');
const firstCode = (page: Page) => page.locator('tbody td').first();
const next = (page: Page) => page.getByRole('button', { name: 'Go to next page' });
const tooltip = (page: Page) => page.locator('[data-slot=tooltip-content]');
const scroller = (page: Page) => page.locator('[data-slot=content]');
const table = (page: Page) => page.locator('[data-slot=table-container]');

const watchShifts = (page: Page) =>
	page.addInitScript(() => {
		const shifts: number[] = [];
		Object.assign(window, { shifts });
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) shifts.push(Reflect.get(entry, 'value'));
		}).observe({ type: 'layout-shift', buffered: true });
	});
const shifts = (page: Page) => page.evaluate(() => Reflect.get(window, 'shifts') as number[]);

const boxes = (page: Page, selector: string) =>
	page.locator(selector).evaluateAll((nodes) =>
		nodes.map((node) => {
			const { x, y, width, height } = node.getBoundingClientRect();
			return { x, y, width, height };
		})
	);

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
]) {
	test(`the title of a sortable column stands above its values at ${viewport.width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		await open(page, full, { path: '/rooms' });
		await expect(rows(page).locator('a').first()).toBeVisible();
		const edges = await page.locator('table').evaluate((table) => {
			const textOf = (cell: Element | undefined) => {
				const range = document.createRange();
				range.selectNodeContents(
					document.createTreeWalker(cell!, NodeFilter.SHOW_TEXT).nextNode()!
				);
				return { text: range.toString(), ...range.getBoundingClientRect().toJSON() };
			};
			const heads = [...table.querySelectorAll('thead th')];
			const cells = [...table.querySelectorAll('tbody tr:first-child td')];
			return heads.flatMap((head, column) => {
				if (!head.hasAttribute('aria-sort')) return [];
				const value = textOf(cells[column]);
				const edge = /^\d/.test(value.text) ? 'right' : 'left';
				return [{ edge, title: textOf(head)[edge], value: value[edge] }];
			});
		});
		expect(new Set(edges.map(({ edge }) => edge))).toEqual(new Set(['left', 'right']));
		for (const { title, value } of edges) expect(title).toBeCloseTo(value, 1);
	});

	test(`a limit from the menu of a row, set and removed by keyboard, survives a reload at ${viewport.width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		await open(page, full, { path: '/bookings?status=requested&status=confirmed' });
		await expect(
			page.getByRole('button', { name: 'Status: Requested or Confirmed', exact: true })
		).toBeVisible();
		await next(page).click();
		const actions = page.getByRole('button', { name: /^Actions for/ });
		await expect(page).toHaveURL(/page=2/);
		await expect(rows(page)).toHaveCount(25);
		await actions.nth(5).press('Enter');
		const limit = page.getByRole('menuitem', { name: /^Only (?!Team)/ }).nth(1);
		const name = (await limit.innerText()).replace('Only ', '');
		await limit.press('Enter');
		await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
		await expect(page).toHaveURL(/\?status=requested&status=confirmed&personId=\d+$/);

		await page.reload();
		await expect(
			page.getByRole('button', { name: 'Status: Requested or Confirmed', exact: true })
		).toBeVisible();
		const chip = page.getByRole('button', { name: `Remove the filter Person: ${name}` });
		await expect(chip).toBeVisible();
		await expect
			.poll(async () => {
				const people = await rows(page).locator('td:nth-child(3)').allInnerTexts();
				return [...new Set(people.map((text) => text.split('\n').at(-1)))];
			})
			.toEqual([name]);
		const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
		expect(wide).toBe(0);
		await chip.press('Enter');
		await expect(page).toHaveURL(/\?status=requested&status=confirmed$/);
		await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
	});

	test(`placeholders have the box of the loaded row at ${viewport.width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		await watchShifts(page);
		const { answer } = await open(page, full, { held: true });
		await expect(rows(page)).toHaveCount(25);
		const placeholders = await boxes(page, 'tbody tr[aria-hidden], th, tbody td');
		answer();
		await expect(firstCode(page)).toHaveText('BK-1');
		expect(await boxes(page, 'tbody tr, th, tbody td')).toEqual(placeholders);

		await next(page).click();
		await expect(firstCode(page)).toHaveText('BK-26');
		await page.getByRole('button', { name: 'Start' }).click();
		await expect(firstCode(page)).toHaveText(`BK-${manifest.B4.bookingId}`);
		expect(await shifts(page)).toEqual([]);
	});
}

test('columns and page stay in place when a scrollbar comes or goes', async ({ page, full }) => {
	await open(page, full);
	await expect(firstCode(page)).toHaveText('BK-1');
	const heads = await boxes(page, 'th');
	const overflows = (node: Element) => node.scrollHeight > node.clientHeight;
	expect(await table(page).evaluate(overflows)).toBe(true);

	await page.getByRole('searchbox').fill(manifest.B3.term);
	await expect(rows(page)).toHaveCount(3);
	expect(await table(page).evaluate(overflows)).toBe(false);
	expect(await boxes(page, 'th')).toEqual(heads);

	expect(await scroller(page).evaluate(overflows)).toBe(false);
	await page.setViewportSize({ width: 1440, height: 380 });
	expect(await scroller(page).evaluate(overflows)).toBe(true);
	expect(await boxes(page, 'th')).toEqual(heads);
});

test('the message of an empty list stays in sight on a phone', async ({ page, full }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await open(page, full);
	await page.getByRole('searchbox').fill('zzz');
	const message = page.getByText('No results.');
	await expect(message).toBeInViewport({ ratio: 1 });
	await table(page).evaluate((node) => node.scrollTo(node.scrollWidth, 0));
	await expect(message).toBeInViewport({ ratio: 1 });
});

test('paging keeps both scroll positions and Back returns to the page before', async ({
	page,
	full
}) => {
	await page.setViewportSize({ width: 1280, height: 480 });
	await open(page, full);
	await expect(firstCode(page)).toHaveText('BK-1');
	const visits = await page.evaluate(() => history.length);
	const offsets = () =>
		Promise.all([scroller(page), table(page)].map((area) => area.evaluate((n) => n.scrollTop)));
	await table(page).evaluate((node) => node.scrollTo(0, 300));
	await scroller(page).evaluate((node) => node.scrollTo(0, node.scrollHeight));
	const before = await offsets();
	expect(Math.min(...before)).toBeGreaterThan(0);

	await next(page).click();
	await expect(firstCode(page)).toHaveText('BK-26');
	expect(await offsets()).toEqual(before);
	expect(await page.evaluate(() => history.length)).toBe(visits + 1);
	await expect(page).toHaveURL(/[?&]page=2&/);

	await page.goBack();
	await expect(firstCode(page)).toHaveText('BK-1');
	expect(await offsets()).toEqual(before);
	await expect(page).toHaveURL(/\/bookings$/);
});

test('a reload on page 3 keeps the page, and Previous shows page 2', async ({ page, full }) => {
	await open(page, full);
	for (const code of ['BK-26', 'BK-51']) {
		await next(page).click();
		await expect(firstCode(page)).toHaveText(code);
	}
	await page.reload();
	await expect(firstCode(page)).toHaveText('BK-51');
	await page.getByRole('button', { name: 'Go to previous page' }).click();
	await expect(firstCode(page)).toHaveText('BK-26');
});

test('the search field keeps focus and caret while the list changes', async ({ page, full }) => {
	await open(page, full);
	await expect(firstCode(page)).toHaveText('BK-1');
	const search = page.getByRole('searchbox');
	await search.pressSequentially('qull');
	await search.press('ArrowLeft');
	await search.press('ArrowLeft');
	await search.press('i');
	await expect(rows(page)).toHaveCount(3);
	await expect(search).toBeFocused();
	await search.press('X');
	await expect(search).toHaveValue('quiXll');
});

test('clipped text shows in full on hover and keyboard focus, fitting text stays passive', async ({
	page,
	start
}) => {
	const persons = set.persons.map((person) =>
		person.id === three.bookings[0]?.personId ? { ...person, name: LONG_NAME } : person
	);
	const demo = await start({ ...three, persons });
	await open(page, demo);
	const clipped = rows(page).nth(0).getByText(LONG_NAME, { exact: true });
	const fitting = rows(page).nth(0).getByText('Team Heron', { exact: true });
	await expect(clipped).toHaveAttribute('tabindex', '0');

	await clipped.hover();
	await expect(tooltip(page)).toHaveText(LONG_NAME);
	await expect(tooltip(page)).toBeInViewport({ ratio: 1 });
	await fitting.hover();
	await expect(tooltip(page)).toHaveCount(0);
	await expect(fitting).not.toHaveAttribute('tabindex');

	await page.mouse.move(0, 0);
	await page.getByRole('link', { name: 'BK-1' }).focus();
	await page.keyboard.press('Tab');
	await expect(clipped).toBeFocused();
	await expect(tooltip(page)).toHaveText(LONG_NAME);
	await page.keyboard.press('Escape');
	await expect(tooltip(page)).toHaveCount(0);

	await clipped.hover();
	await expect(tooltip(page)).toHaveText(LONG_NAME);
	await fitting.hover();
	await page.mouse.move(0, 0);
	await expect(clipped).toBeFocused();
	await expect(tooltip(page)).toHaveCount(0);

	await clipped.hover();
	await expect(tooltip(page)).toHaveText(LONG_NAME);
	const [booking] = three.bookings;
	await Effect.runPromise(
		demo.client.RemoveBooking({ bookingId: booking?.id ?? '', roomId: booking?.roomId ?? '' })
	);
	await returnToTab(page);
	await expect(rows(page)).toHaveCount(2);
	await expect(tooltip(page)).toHaveCount(0);
});

test('rows stay during a cut connection and heal after it without a reload', async ({
	page,
	few
}) => {
	await open(page, few);
	await expect(rows(page)).toHaveCount(3);
	await page.evaluate(() => Object.assign(window, { sameDocument: true }));

	await page.getByRole('button', { name: 'All statuses' }).click();
	await expect(page.getByRole('option', { name: 'Confirmed' })).toBeVisible();
	await Effect.runPromise(few.cut);
	const failed = page.waitForEvent('requestfailed');
	await returnToTab(page);
	await failed;
	await expect(rows(page)).toHaveCount(3);
	await page.getByRole('option', { name: 'Confirmed' }).click();
	await expect(rows(page)).toHaveText(['Failed to load bookings. Trying again.']);

	await Effect.runPromise(few.restore);
	await expect(firstCode(page)).toHaveText('BK-1');
	await page.getByRole('button', { name: 'Clear all' }).click();
	await expect(rows(page)).toHaveCount(3);
	expect(await page.evaluate(() => Reflect.get(window, 'sameDocument'))).toBe(true);
});

test('nothing on the page keeps repainting while it loads or after', async ({ page, full }) => {
	const running = () =>
		page.evaluate(() =>
			document
				.getAnimations()
				.filter((animation) => animation.effect?.getComputedTiming().iterations === Infinity)
				.map((animation) => String(Reflect.get(animation, 'animationName')))
		);
	const { answer } = await open(page, full, { held: true });
	await expect(rows(page)).toHaveCount(25);
	expect(await running()).toEqual([]);
	answer();
	await expect(firstCode(page)).toHaveText('BK-1');
	expect(await running()).toEqual([]);
});

test('a person closes the sidebar as soon as they see it, and it is closed after a reload', async ({
	page,
	full
}) => {
	await holdTasks(page, '[aria-label="Toggle sidebar"]');
	await open(page, full);
	await page.getByRole('button', { name: 'Toggle sidebar' }).click();
	await page.reload();
	await expect(page.getByRole('button', { name: 'Toggle sidebar' })).toHaveAttribute(
		'aria-expanded',
		'false'
	);
});

test('the sidebar narrows to icons on a wide page and opens as a sheet on a phone', async ({
	page,
	full
}) => {
	await open(page, full);
	const sidebar = page.locator('#sidebar');
	const link = page.getByRole('link', { name: 'Bookings' });
	const width = () => sidebar.evaluate((node) => node.getBoundingClientRect().width);
	expect(await width()).toBe(288);
	await page.getByRole('button', { name: 'Toggle sidebar' }).click();
	await expect.poll(width).toBe(48);
	await page.reload();
	await expect(rows(page)).not.toHaveCount(0);
	expect(await width()).toBe(48);
	await expect(link).toBeInViewport({ ratio: 1 });

	const lists = page.getByRole('navigation', { name: 'Menu' }).getByRole('link');
	const name = page.locator('[data-slot=tooltip-content]');
	await lists.filter({ hasText: 'Repairs' }).hover();
	await expect(name).toHaveText('Repairs');
	await tabTo(lists.filter({ hasText: 'Rooms' }));
	await expect(name).toHaveText('Rooms');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
	await page.goto(new URL('/overdue', page.url()).href);
	await expect(lists.filter({ hasText: 'Repairs' })).toHaveAttribute('aria-current', 'true');

	await page.setViewportSize({ width: 390, height: 844 });
	const trigger = page.getByRole('button', { name: 'Open sidebar' });
	await trigger.click();
	const sheet = page.getByRole('dialog', { name: 'Sidebar' });
	await expect(sheet.getByRole('link', { name: 'Bookings' })).toBeInViewport();
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(trigger).toBeFocused();
});

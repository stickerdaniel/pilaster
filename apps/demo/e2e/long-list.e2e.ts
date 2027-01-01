import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { holdBack, open, openBoard, returnToTab, set, tabTo, test, visit } from './demo.ts';

const ALL = 'page_size=10000';
const PHONE = { width: 390, height: 844 };

const repairs = Array.from({ length: 6 }, (_, copy) =>
	set.repairs
		.filter(({ archived }) => !archived)
		.map((repair) => ({ ...repair, id: `${repair.id}-${copy}`, title: `${repair.title} ${copy}` }))
).flat();
const many = { ...set, bookings: set.bookings.slice(0, 8), repairs };

const box = (page: Page) => page.locator('[data-slot=table-container]').first();
const row = (page: Page, index: number) =>
	page.locator(`tbody tr[data-index="${index}"]:not([aria-hidden])`);
const cell = (page: Page, index: number, field: string) =>
	row(page, index).locator(`[data-cell="${field}"]`);
const foot = (page: Page, text: string | RegExp) => page.getByText(text, { exact: true });
const sizes = (page: Page) => page.getByRole('combobox', { name: 'Rows per page' });

const scrollTo = (page: Page, index: number) =>
	box(page).evaluate((box, index) => {
		box.scrollTop = index * 49;
	}, index);

const placesAsked = (page: Page, tag = 'BookingPage') => {
	const asked: unknown[] = [];
	page.on('request', (request) => {
		const body = request.postData() ?? '';
		if (body.includes(`"tag":"${tag}"`)) asked.push(/"after":(null|\d+|\{|")/.exec(body)?.[1]);
	});
	return asked;
};

const openAll = async (
	page: Page,
	demo: Parameters<typeof open>[1],
	{ path = '/bookings', ...options }: Parameters<typeof open>[2] = {}
) => {
	const opened = await open(page, demo, {
		path: `${path}${path.includes('?') ? '&' : '?'}${ALL}`,
		...options
	});
	await expect(foot(page, /^Rows 1 to \d+ of [\d,]+$/)).toBeVisible();
	return opened;
};

test('a person takes All with the keyboard, drags to the middle with one request and scrolls on', async ({
	page,
	full
}) => {
	const asked = placesAsked(page);
	const { settled } = await open(page, full);
	await expect(foot(page, 'Page 1 of 40')).toBeVisible();
	await tabTo(sizes(page));
	await page.keyboard.press('Enter');
	await expect(page.getByRole('option')).toHaveText(['25', '50', '100', 'All']);
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await expect(foot(page, 'Rows 1 to 10 of 1,000')).toBeVisible();
	await expect(sizes(page)).toContainText('All');
	await expect(page.getByRole('button', { name: /^Go to/ })).toHaveCount(0);
	await expect(page.getByRole('table')).toHaveAttribute('aria-rowcount', '1001');
	await expect(row(page, 0)).toHaveAttribute('aria-rowindex', '2');

	await settled();
	asked.length = 0;
	await box(page).evaluate(async (box) => {
		const holdsBar = new AbortController();
		document.addEventListener('scrollend', (event) => event.stopImmediatePropagation(), {
			capture: true,
			signal: holdsBar.signal
		});
		for (let step = 1; step <= 20; step += 1) {
			box.scrollTop = (700 * 49 * step) / 20;
			await new Promise(requestAnimationFrame);
		}
		holdsBar.abort();
		box.dispatchEvent(new Event('scrollend'));
	});
	await expect(row(page, 700)).toContainText('BK-701');
	await expect(row(page, 700)).toHaveAttribute('aria-rowindex', '702');
	await expect(foot(page, 'Rows 701 to 710 of 1,000')).toBeVisible();
	expect(asked).toHaveLength(1);
	expect(Number(asked[0])).toBeGreaterThan(600);
	expect(Number(asked[0])).toBeLessThan(700);

	await scrollTo(page, 725);
	await expect(row(page, 760)).toHaveCount(0);
	await scrollTo(page, 750);
	await expect(row(page, 758)).toBeVisible();
	await scrollTo(page, 725);
	await scrollTo(page, 700);
	await scrollTo(page, 675);
	await scrollTo(page, 650);
	await expect(row(page, 650)).toContainText('BK-651');
	await expect(row(page, 650).getByRole('button', { name: /^Actions for/ })).toBeEnabled();
	expect(asked.slice(1).toSorted()).toEqual(['"', '{']);
});

test('Home, End and the arrow keys reach the rows, and the way back from a record leads to its row', async ({
	page,
	full
}) => {
	await openAll(page, full);
	await tabTo(row(page, 0).getByRole('link'));
	await page.keyboard.press('End');
	await expect(row(page, 999).getByRole('link')).toBeFocused();
	await expect(foot(page, 'Rows 991 to 1,000 of 1,000')).toBeVisible();
	for (let step = 0; step < 14; step += 1) await page.keyboard.press('ArrowUp');
	await expect(row(page, 985).getByRole('link')).toBeFocused();
	await expect(row(page, 985)).toBeInViewport();
	await page.keyboard.press('Home');
	await expect(row(page, 0).getByRole('link')).toBeFocused();
	await page.evaluate(() => {
		for (let step = 0; step < 14; step += 1)
			document.activeElement?.dispatchEvent(
				new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
			);
	});
	await expect(row(page, 14).getByRole('link')).toBeFocused();
	await expect(row(page, 14)).toBeInViewport();

	await scrollTo(page, 700);
	const link = row(page, 704).getByRole('link');
	await expect(link).toHaveText('BK-705');
	const before = await row(page, 704).boundingBox();
	await link.click();
	await expect(page.getByRole('heading', { level: 1 })).toContainText('BK-705');
	await page.goBack();
	await expect(row(page, 704)).toBeInViewport();
	await expect(foot(page, 'Rows 701 to 710 of 1,000')).toBeVisible();
	expect(await row(page, 704).boundingBox()).toEqual(before);
});

test('Home and End reach their row when they follow the focus at once', async ({ page, full }) => {
	await openAll(page, full);
	for (const [from, key, to] of [
		[0, 'End', 999],
		[999, 'Home', 0]
	] as const) {
		const link = row(page, from).getByRole('link');
		await link.evaluate((link, key) => {
			link.blur();
			link.focus();
			link.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
		}, key);
		await expect(row(page, to).getByRole('link')).toBeFocused();
		await expect(row(page, to)).toBeInViewport();
	}
});

test('the row at the upper edge stays there when somebody takes a row above it out of the list', async ({
	page,
	start
}) => {
	const demo = await start(set);
	await openAll(page, demo, { path: '/bookings?status=requested' });
	const total = async () =>
		Number(/of ([\d,]+)$/.exec((await foot(page, /^Rows \d/).textContent()) ?? '')?.[1]);
	const before = await total();
	await scrollTo(page, 150);
	const key = await row(page, 150).getAttribute('data-key');
	const held = page.locator(`tr[data-key="${key}"]`);
	const place = await held.boundingBox();
	const [first] = set.bookings.filter(({ status }) => status === 'requested');
	if (!first) throw new Error('No booking is requested.');
	await Effect.runPromise(
		demo.client.ConfirmBooking({ bookingId: first.id, roomId: first.roomId })
	);
	await returnToTab(page);
	await expect.poll(total).toBe(before - 1);
	await expect(held).toHaveAttribute('data-index', '149');
	expect(await held.boundingBox()).toEqual(place);
});

test('values typed row by row go past the first hundred rows, and a sorted value stays until "Sort again"', async ({
	page,
	start
}) => {
	const demo = await start(many);
	await openAll(page, demo, { path: '/repairs?sort=cost.asc' });
	await scrollTo(page, 95);
	await cell(page, 97, 'cost').focus();
	await page.keyboard.press('Enter');
	for (let value = 0; value < 8; value += 1) {
		await expect(cell(page, 97 + value, 'cost').locator('input')).toBeFocused();
		await page.keyboard.type(String(9000 + value));
		await page.keyboard.press('Enter');
	}
	await expect(cell(page, 105, 'cost').locator('input')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(cell(page, 104, 'cost')).toContainText('9,007');
	await scrollTo(page, 95);
	await expect(cell(page, 97, 'cost')).toContainText('9,000');
	const id = await row(page, 97).getAttribute('data-key');
	await page.getByRole('button', { name: 'Sort again' }).click();
	await expect(row(page, 97)).not.toHaveAttribute('data-key', id ?? '');
	await expect(page.getByRole('button', { name: 'Sort again' })).toHaveCount(0);
	const dearest = repairs.filter(({ cost }) => cost !== null).length - 1;
	await scrollTo(page, dearest);
	await expect(cell(page, dearest, 'cost')).toContainText('9,007');
});

test('changed rows keep their places while the rows below them arrive, and the keys go on', async ({
	page,
	start
}) => {
	const demo = await start(many);
	await openAll(page, demo, { path: '/repairs?sort=cost.asc' });
	const { held, release } = await holdBack(page, 'RepairPage');
	await scrollTo(page, 93);
	await expect.poll(() => held.length).toBeGreaterThan(0);
	await cell(page, 98, 'cost').focus();
	await page.keyboard.press('Enter');
	for (const index of [98, 99]) {
		await expect(cell(page, index, 'cost').locator('input')).toBeFocused();
		await page.keyboard.type(String(8000 + index));
		await page.keyboard.press('Enter');
	}
	await page.keyboard.type('8100');
	await page.keyboard.press('Enter');
	await page.keyboard.type('8101');
	release();
	await expect(cell(page, 101, 'cost').locator('input')).toHaveValue('8101');
	await page.keyboard.press('Enter');
	await expect(page.getByText('4 repairs are out of order.')).toBeVisible();
	for (const index of [98, 99, 100, 101])
		await expect(cell(page, index, 'cost')).toContainText((8000 + index).toLocaleString('en'));
});

test('a value that a person leaves behind by scrolling is saved, and its row is still there', async ({
	page,
	start
}) => {
	const demo = await start(many);
	await openAll(page, demo, { path: '/repairs' });
	const id = (await cell(page, 2, 'cost').getAttribute('data-row')) ?? '';
	const costOf = async () =>
		(await Effect.runPromise(demo.client.RepairDetails({ id })))?.record.cost;
	await cell(page, 2, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('815');
	await expect(cell(page, 2, 'cost').locator('input')).toHaveValue('815');
	await scrollTo(page, 450);
	await expect(row(page, 455)).toBeVisible();
	await expect.poll(costOf).toBe(815);

	await scrollTo(page, 0);
	await cell(page, 2, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('4711');
	await expect(cell(page, 2, 'cost').locator('input')).toHaveValue('4711');
	for (let place = 20; place <= 480; place += 20) {
		await scrollTo(page, place);
		await expect(row(page, place + 3)).toBeVisible();
	}
	await expect(cell(page, 2, 'cost').locator('input')).toHaveValue('4711');
	await page.keyboard.press('Enter');
	await expect.poll(costOf).toBe(4711);
});

test('a list that a person scrolls right after Escape stays where they scrolled', async ({
	page,
	start
}) => {
	const { settled } = await openAll(page, await start(many), { path: '/repairs' });
	await cell(page, 2, 'cost').focus();
	await page.keyboard.press('Enter');
	await expect(cell(page, 2, 'cost').locator('input')).toBeFocused();
	await box(page).evaluate((box) => {
		document.activeElement?.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
		);
		box.scrollTop = 450 * 49;
	});
	await expect(page.locator('[data-cell="cost"] input')).toHaveCount(0);
	await settled();
	await expect(row(page, 455)).toBeInViewport();
});

test('the way to a value that is not saved leads back over hundreds of rows', async ({
	page,
	start
}) => {
	const demo = await start(many);
	await openAll(page, demo, { path: '/repairs' });
	const id = (await cell(page, 2, 'cost').getAttribute('data-row')) ?? '';
	await cell(page, 2, 'cost').focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('140');
	await Effect.runPromise(demo.client.ArchiveRepair({ id }));
	await page.keyboard.press('Enter');
	await expect(foot(page, '1 value is not saved.')).toBeVisible();
	await page.keyboard.press('Escape');
	await scrollTo(page, 450);
	await expect(row(page, 455)).toBeVisible();
	await page.getByRole('button', { name: 'Go to next', exact: true }).click();
	const value = page.locator(`[data-row="${id}"][data-cell="cost"] input`);
	await expect(value).toBeInViewport();
	await expect(value).toHaveValue('140');
});

test('the box in the head takes every row, and the run names the row that a person took out', async ({
	page,
	start
}) => {
	const demo = await start(many);
	await openAll(page, demo, { path: '/repairs' });
	const sent: string[] = [];
	page.on('request', (request) => {
		const body = request.postData() ?? '';
		if (/"tag":"\w+OnMany"/.test(body)) sent.push(body);
	});
	const all = page.getByRole('checkbox', { name: 'Select all rows' });
	await row(page, 1).getByRole('checkbox').click();
	await expect(all).toHaveAttribute('aria-checked', 'mixed');
	await all.click();
	await expect(all).not.toBeChecked();
	await all.click();
	await expect(all).toBeChecked();
	const status = page.getByRole('status').filter({ hasText: 'selected' });
	await expect(status).toHaveText(`${repairs.length} of ${repairs.length} repairs selected`);
	await scrollTo(page, 300);
	await row(page, 303).getByRole('checkbox').click();
	await expect(row(page, 303).getByRole('checkbox')).not.toBeChecked();
	await expect(status).toHaveText(`${repairs.length - 1} of ${repairs.length} repairs selected`);
	const href = await row(page, 303).getByRole('link').first().getAttribute('href');
	const out = href?.split('/').at(-1);
	await scrollTo(page, 0);
	await expect(all).toHaveAttribute('aria-checked', 'mixed');
	await page
		.getByRole('button', { name: /^Actions for/ })
		.first()
		.click();
	await page.getByRole('menuitem', { name: /^Archive/ }).click();
	const question = page.getByRole('dialog');
	await expect(question).toContainText(`${repairs.length - 1} selected repairs`);
	await question.getByRole('button', { name: /^Archive/ }).click();
	await expect.poll(() => sent.length).toBeGreaterThan(0);
	expect(sent.join('')).toContain(`"except":[${JSON.stringify(out)}]`);
});

for (const [what, all, alone, five] of [
	['ticks', false, 2, 7],
	['takes out', true, repairs.length - 2, repairs.length - 7]
] as const)
	test(`Shift after a long way ${what} one row, says so and starts there`, async ({
		page,
		start
	}) => {
		await openAll(page, await start(many), { path: '/repairs' });
		if (all) await page.getByRole('checkbox', { name: 'Select all rows' }).click();
		await row(page, 0).getByRole('checkbox').click();
		await scrollTo(page, 446);
		await row(page, 450)
			.getByRole('checkbox')
			.click({ modifiers: ['Shift'] });
		const status = page.getByRole('status');
		const told = 'Took this row alone. The first one is no longer loaded, so Shift starts here.';
		await expect(status.filter({ hasText: told })).toBeVisible();
		const actions = page.getByRole('button', { name: /^Actions for [\d,]+ selected/ });
		await expect(actions).toHaveAccessibleName(`Actions for ${alone} selected repairs`);
		await row(page, 455)
			.getByRole('checkbox')
			.click({ modifiers: ['Shift'] });
		await expect(status.filter({ hasText: 'selected' })).toHaveText(
			`${five} of ${repairs.length} repairs selected`
		);
	});

test('a list of more than 10,000 rows names the limit instead of All', async ({ page, full }) => {
	await page.route('**/api/', async (route) => {
		if (!route.request().postData()?.includes('"tag":"BookingCount"')) return route.fallback();
		const answer = await route.fetch();
		const body = (await answer.text()).replace('"value":1000', '"value":100001');
		return route.fulfill({ response: answer, body });
	});
	await open(page, full, { path: `/bookings?${ALL}` });
	await expect(foot(page, '100,001 bookings')).toBeVisible();
	await expect(foot(page, 'Page 1 of 1,001')).toBeVisible();
	await sizes(page).click();
	const limit = page.getByRole('option', { name: 'All, up to 10,000' });
	await expect(limit).toHaveAttribute('aria-disabled', 'true');
	await limit.click({ force: true });
	await expect(foot(page, 'Page 1 of 1,001')).toBeVisible();
});

test('a source without places has no All', async ({ page }) => {
	await openBoard(page, `/repairs?${ALL}`);
	await expect(foot(page, /^Page 1 of/)).toBeVisible();
	await sizes(page).click();
	await expect(page.getByRole('option')).toHaveText(['25', '50', '100']);
	await page.keyboard.press('Escape');
	await visit(page, '/rooms');
	await expect(foot(page, /^Page 1 of/)).toBeVisible();
	await sizes(page).click();
	await expect(page.getByRole('option')).toHaveText(['25', '50', '100', 'All']);
});

test('a phone and a person who changes nothing scroll through all rows', async ({ page, full }) => {
	const member = set.persons.find(({ role }) => role === 'member')?.id ?? '';
	await page.setViewportSize(PHONE);
	await openAll(page, full, { person: member });
	const total = Number(
		/of ([\d,]+)$/.exec((await foot(page, /^Rows \d/).textContent()) ?? '')?.[1]?.replace(',', '')
	);
	await scrollTo(page, total);
	await expect(row(page, total - 1)).toBeInViewport();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
	).toBeLessThanOrEqual(0);
});

test('archived repairs come back at once up to a hundred, and one more asks first', async ({
	page,
	start
}) => {
	const [target] = set.repairs.filter(({ archived }) => archived);
	if (!target) throw new Error('No repair is archived.');
	const archived = Array.from({ length: 260 }, (_, index) => ({
		...target,
		id: `old-${index}`,
		title: `Old repair ${index}`
	}));
	const demo = await start({ ...many, repairs: [...archived, ...repairs] });
	await openAll(page, demo, { path: '/repairs?archived=true' });
	const dialog = page.getByRole('dialog');
	const pick = async (last: number) => {
		await row(page, 0).getByRole('checkbox').click();
		await scrollTo(page, last - 4);
		await row(page, last)
			.getByRole('checkbox')
			.click({ modifiers: ['Shift'] });
		await expect(page.getByRole('status').filter({ hasText: 'selected' })).toContainText(
			`${last + 1} of`
		);
		await page
			.getByRole('button', { name: /^Actions for/ })
			.first()
			.click();
		await page.getByRole('menuitem', { name: `Restore ${last + 1} repairs` }).click();
	};
	await pick(100);
	await expect(dialog).toContainText('101');
	await page.keyboard.press('Escape');
	await page.getByRole('checkbox', { name: 'Select all rows' }).click();
	await scrollTo(page, 0);
	await pick(99);
	await expect(foot(page, /^Rows [\d,]+ to \d+ of 160$/)).toBeVisible();
	await expect(dialog).toContainText('100 done.');
});

test('a person who opens All asks for one page, also while the code for all rows is on its way', async ({
	page,
	full
}) => {
	const code = Promise.withResolvers<void>();
	await page.route('**/assets/long-table-*.js', async (route) => {
		await code.promise;
		await route.fallback();
	});
	const asked = placesAsked(page);
	const { settled } = await open(page, full, { path: `/bookings?${ALL}` });
	await expect(page.locator('tbody')).toContainText('BK-1');
	code.resolve();
	await expect(foot(page, 'Rows 1 to 10 of 1,000')).toBeVisible();
	await settled();
	expect(asked).toEqual(['null']);
});

test('a room with several requests keeps its ticks together, and the box takes them all', async ({
	page,
	start
}) => {
	const [asked] = set.bookings.filter(({ status }) => status === 'requested');
	if (!asked) throw new Error('No booking is requested.');
	const places = set.rooms.filter(({ status }) => status === 'open');
	const bookings = Array.from({ length: 300 }, (_, index) => ({
		...asked,
		id: `r${String(index).padStart(3, '0')}`,
		roomId: places[index % places.length]?.id ?? '',
		start: asked.start + index * 3_600_000,
		end: asked.start + index * 3_600_000 + 1_800_000
	}));
	await openAll(page, await start({ ...set, bookings }), { path: '/requests' });
	await row(page, 0).getByRole('checkbox').click();
	const again = places.length * Math.ceil(200 / places.length);
	await scrollTo(page, again - 2);
	await expect(row(page, again).getByRole('checkbox')).toBeChecked();
	await expect(row(page, again + 1).getByRole('checkbox')).not.toBeChecked();
	const all = page.getByRole('checkbox', { name: 'Select all rows' });
	await all.click();
	await expect(row(page, again).getByRole('checkbox')).not.toBeChecked();
	await all.click();
	await scrollTo(page, again - 2);
	await expect(row(page, again + 1).getByRole('checkbox')).toBeChecked();
	await expect(page.getByRole('status').filter({ hasText: 'selected' })).toHaveText(
		'300 of 300 requests selected'
	);
});

test('the bars of a room are there in the third hundred, with one request for each page', async ({
	page,
	start
}) => {
	const [first] = set.rooms;
	if (!first) throw new Error('No room is there.');
	const rooms = Array.from({ length: 260 }, (_, index) => ({
		...first,
		id: `hall-${index}`,
		name: `Hall ${index}`
	}));
	const tallies = placesAsked(page, 'BookingTally');
	const pages = placesAsked(page, 'RoomPage');
	const demo = await start({ ...set, rooms: [...set.rooms, ...rooms] });
	const { settled } = await openAll(page, demo, { path: '/rooms' });
	await scrollTo(page, 230);
	await expect(row(page, 233).getByText(/in 7 days, day by day:/)).toHaveCount(1);
	await scrollTo(page, 205);
	await expect.poll(() => pages.length).toBe(3);
	await expect(row(page, 208).getByText(/in 7 days, day by day:/)).toHaveCount(1);
	await settled();
	expect(tallies).toHaveLength(pages.length);
});

test('a list on the page of a room keeps its pages for a person who chose All', async ({
	page,
	full
}) => {
	await openAll(page, full);
	const [room] = set.rooms;
	const search = `Bookings.${ALL}&bookings.${ALL}`;
	await visit(page, `/rooms/${room?.id}?${search}`);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(room?.name ?? '-');
	await expect(foot(page, /^Page 1 of \d+$/).first()).toBeVisible();
	await expect(foot(page, /^Rows \d/)).toHaveCount(0);
});

for (const width of [1440, PHONE.width])
	test(`two lines of a title fit a row of All at ${width} px and come with the page`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 844 });
		const locations = Array.from({ length: 8 }, (_, copy) =>
			set.locations.map((each) => ({ ...each, id: `${each.id}-${copy}`, slug: `door-${copy}` }))
		).flat();
		const asked: string[] = [];
		page.on('request', (request) => {
			const tag = /"tag":"(Location\w+)"/.exec(request.postData() ?? '')?.[1];
			if (tag) asked.push(tag);
		});
		await openAll(page, await start({ ...set, bookings: [], repairs: [], rooms: [], locations }), {
			path: '/locations'
		});
		await expect(row(page, 0)).toContainText('door-');
		expect(asked.filter((tag) => tag === 'LocationPage')).toHaveLength(1);
		expect(asked).not.toContain('LocationDetails');
		expect(asked).not.toContain('LocationChoices');
		await scrollTo(page, 200);
		await expect(row(page, 201)).toContainText('door-');
		const rows = await page.locator('tbody tr[data-index]:not([aria-hidden])').evaluateAll((all) =>
			all.map((row) => {
				const { top, bottom, height } = row.getBoundingClientRect();
				const lines = [...row.querySelectorAll('*')].filter((each) =>
					/^door-\d$/.test(each.textContent ?? '')
				);
				const isOut = [row.querySelector('a') ?? row, ...lines].some((line) => {
					const { top: from, bottom: to } = line.getBoundingClientRect();
					return from < top || to > bottom;
				});
				return { height, isOut: isOut || lines.length === 0 };
			})
		);
		expect(rows.length).toBeGreaterThan(10);
		expect(rows.filter(({ height, isOut }) => height !== 49 || isOut)).toEqual([]);
	});

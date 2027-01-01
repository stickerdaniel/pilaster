import { expect, type Page } from '@playwright/test';
import type { Booking } from '../src/booking.ts';
import {
	drawn,
	firstFocus,
	holdTasks,
	open,
	openBoard,
	set,
	standsStill,
	test,
	write
} from './demo.ts';
import type {} from './yard.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const requested = few.bookings.find(({ status }) => status === 'requested') as Booking;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const surface = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const reason = (page: Page, name: string) => surface(page, name).getByLabel('Reason');
const question = (page: Page) => page.getByRole('alertdialog');
const lengthOf = (page: Page) => page.evaluate(() => history.length);

const LIST = '/bookings';
const RECORD = `/bookings/${requested.id}`;
const NEW = { name: 'New booking', at: `${LIST}/new` };
const DECLINE = `Decline ${requested.code}`;
const EDIT = { name: `Edit ${requested.code}`, at: `${RECORD}/edit` };

const holdJumps = async (page: Page) => {
	await page.addInitScript(() => {
		const jump = history.go.bind(history);
		let held: number[] | undefined;
		history.go = (delta = 0) => void (held ? held.push(delta) : jump(delta));
		Object.assign(window, {
			holdJumps: () => (held = []),
			hasJump: () => held !== undefined && held.length > 0,
			releaseJumps: (further: number) => {
				const arrived = new Promise((arrive) =>
					addEventListener('popstate', arrive, { once: true })
				);
				for (const delta of held ?? []) jump(delta + further);
				held = undefined;
				return arrived;
			}
		});
	});
	return {
		hold: () => page.evaluate(() => void Reflect.get(window, 'holdJumps')()),
		caught: () => page.waitForFunction(() => Reflect.get(window, 'hasJump')()),
		release: (further = 0) =>
			page.evaluate(
				async (further) => void (await Reflect.get(window, 'releaseJumps')(further)),
				further
			)
	};
};

const openNew = (page: Page) => button(page, 'New booking').click();
const openEdit = (page: Page) => button(page, 'Edit').click();
const editInList = async (page: Page) => {
	await button(page, `Actions for ${requested.code}`).click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
};

const AGAIN = [
	{ way: 'New', from: LIST, first: openNew, press: openNew, form: NEW },
	{ way: 'Edit', from: RECORD, first: openEdit, press: openEdit, form: EDIT },
	{ way: 'Edit of a row after New', from: LIST, first: openNew, press: editInList, form: EDIT }
];

for (const { way, from, first, press, form } of AGAIN)
	test(`${way}: a form that a person asks for while the browser still goes back stays open`, async ({
		page,
		full
	}) => {
		const jumps = await holdJumps(page);
		await open(page, full, { path: from });
		await first(page);
		await firstFocus(page);
		const entries = await lengthOf(page);
		await jumps.hold();
		await page.keyboard.press('Escape');
		await jumps.caught();
		await press(page);
		await jumps.release();
		await expect(page).toHaveURL(new RegExp(`${form.at}$`));
		await write(reason(page, form.name), 'Quarterly review');
		expect(await lengthOf(page)).toBe(entries);

		await page.goBack();
		await button(page, 'Keep editing').click();
		await expect(reason(page, form.name)).toHaveValue('Quarterly review');
		await expect(page).toHaveURL(new RegExp(`${form.at}$`));
		await page.goBack();
		await button(page, 'Discard').click();
		await expect(surface(page, form.name)).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`${from}$`));
		await page.goForward();
		await firstFocus(page);
		await expect(surface(page, form.name)).toBeVisible();
		await expect(page).toHaveURL(new RegExp(`${form.at}$`));
	});

test('an action that a person asks for while the browser still goes back stays open', async ({
	page,
	full
}) => {
	const jumps = await holdJumps(page);
	await open(page, full, { path: LIST });
	await page.getByRole('link', { name: requested.code, exact: true }).click();
	await openEdit(page);
	await firstFocus(page);
	await jumps.hold();
	await page.keyboard.press('Escape');
	await jumps.caught();
	await button(page, 'Decline').click();
	await drawn(page);
	await page.keyboard.press('x');
	await jumps.release();
	await expect(page).toHaveURL(new RegExp(`${RECORD}$`));
	await write(reason(page, DECLINE), 'The heating is broken.');
	await expect(question(page)).toHaveCount(0);
	await page.goBack();
	await button(page, 'Keep editing').click();
	await expect(reason(page, DECLINE)).toHaveValue('The heating is broken.');
	await expect(page).toHaveURL(new RegExp(`${RECORD}$`));
	await page.goBack();
	await button(page, 'Discard').click();
	await expect(surface(page, /./)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`${LIST}$`));
});

test('a person who goes back one page further meanwhile stays there', async ({ page, full }) => {
	const jumps = await holdJumps(page);
	await open(page, full, { path: '/rooms' });
	await page.getByRole('link', { name: 'Bookings' }).first().click();
	await openNew(page);
	await firstFocus(page);
	await jumps.hold();
	await page.keyboard.press('Escape');
	await jumps.caught();
	await openNew(page);
	await jumps.release(-1);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rooms');
	await drawn(page);
	await expect(surface(page, /./)).toHaveCount(0);
	await expect(page).toHaveURL(/\/rooms$/);
	await button(page, 'New room').click();
	await firstFocus(page);
	await expect(surface(page, 'New room')).toBeVisible();
});

const pressInTheGap = (page: Page, href: string) =>
	page.addInitScript((href) => {
		const jump = history.go.bind(history);
		history.go = (delta = 0) => {
			history.go = jump;
			jump(delta);
			document.querySelector<HTMLAnchorElement>(`nav a[href="${href}"]`)?.click();
		};
	}, href);

test('a link in the menu that a person presses while the browser still goes back leads to its page', async ({
	page,
	full
}) => {
	await pressInTheGap(page, '/rooms');
	await open(page, full, { path: LIST });
	await openNew(page);
	await firstFocus(page);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rooms');
	await drawn(page);
	await expect(page).toHaveURL(/\/rooms$/);
	await expect(surface(page, /./)).toHaveCount(0);
	await button(page, 'New room').click();
	await firstFocus(page);
	await page.keyboard.press('Escape');
	await expect(page).toHaveURL(/\/rooms$/);
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bookings');
	await expect(page).toHaveURL(new RegExp(`${LIST}$`));
	await expect(surface(page, /./)).toHaveCount(0);
});

test('a link that a person presses lands on its page also when the browser goes back to the finished form', async ({
	page,
	full
}) => {
	const jumps = await holdJumps(page);
	await open(page, full, { path: LIST });
	await openNew(page);
	await firstFocus(page);
	await jumps.hold();
	await page.keyboard.press('Escape');
	await jumps.caught();
	await page.locator('nav').getByRole('link', { name: 'Rooms', exact: true }).click();
	await jumps.release();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rooms');
	await drawn(page);
	await expect(page).toHaveURL(/\/rooms$/);
	await expect(surface(page, /./)).toHaveCount(0);
	await page.goBack();
	await expect(page).toHaveURL(new RegExp(`${LIST}$`));
	await expect(surface(page, /./)).toHaveCount(0);
});

const CLOSING = '[role=dialog][data-ending-style]';

test('a person saves two forms in a row and returns to the list, without a finished form behind it', async ({
	page,
	start
}) => {
	const tasks = await holdTasks(page, CLOSING);
	await open(page, await start(few), { path: '/rooms' });
	await page.getByRole('link', { name: 'Bookings' }).first().click();
	await editInList(page);
	await write(reason(page, EDIT.name), 'Quarterly review');
	const entries = await lengthOf(page);
	await button(page, 'Save').click();
	await expect(page.locator(CLOSING)).toHaveCount(1);
	await button(page, 'New booking').press('Enter');
	await tasks.release();
	await expect(surface(page, NEW.name)).toBeVisible();
	await firstFocus(page);
	expect(await lengthOf(page)).toBe(entries);
	await page.keyboard.press('Escape');
	await expect(surface(page, /./)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`${LIST}$`));
	await page.goBack();
	await expect(page).toHaveURL(/\/rooms$/);
});

const save = async (page: Page) => {
	await write(reason(page, EDIT.name), 'Quarterly review');
	await button(page, 'Save').click();
};
const cancel = (page: Page) => button(page, 'Cancel').click();
const escape = (page: Page) => page.keyboard.press('Escape');

const beside = few.bookings.find(({ id }) => id !== requested.id) as Booking;
const ROW = { link: beside.code, at: `${LIST}/${beside.id}` };
const ROOM = { link: 'Amber Lab', at: '/rooms/[^/]+' };

const LEFT = [
	{ way: 'Escape', from: 'the list', form: NEW, first: openNew, leave: escape, next: ROW },
	{ way: 'Escape', from: 'its own address', form: NEW, leave: escape, next: ROW },
	{ way: 'Cancel', from: 'the list', form: NEW, first: openNew, leave: cancel, next: ROW },
	{ way: 'Save', from: 'the list', form: EDIT, first: editInList, leave: save, next: ROW },
	{ way: 'Save', from: 'its own address', form: EDIT, leave: save, next: ROOM, behind: RECORD }
];

for (const { way, from, form, first, leave, next, behind = LIST } of LEFT)
	test(`${way} in a form from ${from}: a record that a person opens at once stays open`, async ({
		page,
		start
	}) => {
		const tasks = await holdTasks(page, CLOSING);
		await open(page, await start(few), { path: first ? LIST : form.at });
		await first?.(page);
		await firstFocus(page);
		await standsStill(page);
		await leave(page);
		await expect(page.locator(CLOSING)).toHaveCount(1);
		await page.getByRole('link', { name: next.link, exact: true }).press('Enter');
		await tasks.release();
		await expect(page.getByRole('heading', { level: 1, name: next.link })).toBeVisible();
		await drawn(page);
		await expect(page).toHaveURL(new RegExp(`${next.at}$`));
		await expect(surface(page, form.name)).toHaveCount(0);
		await page.goBack();
		await expect(page).toHaveURL(new RegExp(`${behind}$`));
		await drawn(page);
		await expect(surface(page, form.name)).toHaveCount(0);
	});

test('a person who opens a record at once is not led past the list when the browser goes back late', async ({
	page,
	start
}) => {
	const jumps = await holdJumps(page);
	const tasks = await holdTasks(page, CLOSING);
	await open(page, await start(few), { path: '/rooms' });
	await page.getByRole('link', { name: 'Bookings' }).first().click();
	await openNew(page);
	await firstFocus(page);
	await standsStill(page);
	await jumps.hold();
	await page.keyboard.press('Escape');
	await expect(page.locator(CLOSING)).toHaveCount(1);
	await page.getByRole('link', { name: ROW.link, exact: true }).press('Enter');
	await jumps.caught();
	await tasks.release();
	await expect(surface(page, NEW.name)).toHaveCount(0);
	await drawn(page);
	await jumps.release();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(ROW.link);
	await drawn(page);
	await expect(page).toHaveURL(new RegExp(`${ROW.at}$`));
	await page.goBack();
	await expect(page).toHaveURL(new RegExp(`${LIST}$`));
});

const goBackAtOnce = (page: Page, pages = 1) =>
	page.evaluate(
		(pages) =>
			new Promise<void>((arrived) => {
				addEventListener('popstate', () => arrived(), { once: true });
				history.go(-pages);
			}),
		pages
	);

for (const { way, form, first, leave } of LEFT.filter(({ from }) => from === 'the list'))
	test(`${way} in a form: a person who goes back at once reaches the page before the list`, async ({
		page,
		start
	}) => {
		const tasks = await holdTasks(page, CLOSING);
		await open(page, await start(few), { path: '/rooms' });
		await page.getByRole('link', { name: 'Bookings' }).first().click();
		await first?.(page);
		await firstFocus(page);
		await standsStill(page);
		await leave(page);
		await expect(page.locator(CLOSING)).toHaveCount(1);
		await goBackAtOnce(page);
		await tasks.release();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rooms');
		await drawn(page);
		await expect(page).toHaveURL(/\/rooms$/);
		await expect(surface(page, form.name)).toHaveCount(0);
	});

const openList = async (page: Page) => {
	await page.getByRole('link', { name: 'Bookings' }).first().click();
	await openNew(page);
};
const followToNew = (page: Page) =>
	page.evaluate((href) => {
		const link = Object.assign(document.createElement('a'), { href });
		document.body.append(link);
		link.click();
	}, NEW.at);

for (const { what, get, pages } of [
	{ what: 'two pages at once', get: openList, pages: 2 },
	{ what: 'from a form that another page led to', get: followToNew, pages: 1 }
])
	test(`a person who goes back ${what} as the form closes stays on that page`, async ({
		page,
		start
	}) => {
		const tasks = await holdTasks(page, CLOSING);
		await open(page, await start(few), { path: '/rooms' });
		await get(page);
		await firstFocus(page);
		await standsStill(page);
		await page.keyboard.press('Escape');
		await expect(page.locator(CLOSING)).toHaveCount(1);
		await goBackAtOnce(page, pages);
		await tasks.release();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rooms');
		await drawn(page);
		await expect(page).toHaveURL(/\/rooms$/);
		await expect(surface(page, NEW.name)).toHaveCount(0);
	});

const holdLateCode = async (page: Page) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	await page.route('**/assets/tip-*.js', async (route) => {
		await promise;
		await route.continue();
	});
	return resolve;
};

for (const { way, from, form, first, leave, behind = LIST } of LEFT)
	test(`${way} in a form from ${from}: a person leaves it while other code still loads, and opens the next one`, async ({
		page,
		start
	}) => {
		const release = await holdLateCode(page);
		await open(page, await start(few), { path: first ? LIST : form.at });
		await first?.(page);
		await firstFocus(page);
		await leave(page);
		await expect(surface(page, form.name)).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`${behind}$`));
		await button(page, behind === LIST ? 'New booking' : 'Edit').click();
		await firstFocus(page);
		await expect(surface(page, behind === LIST ? NEW.name : EDIT.name)).toBeVisible();
		release();
	});

const YARD = 'e2e/yard.html';
const SHIFT = '/shifts/s';
const closeLine = (page: Page) => page.evaluate(() => window.yard.close('line'));
const openLine = (page: Page) => page.evaluate(() => window.yard.open('line'));

for (const from of ['the list', 'its own address'])
	test(`a record that a person opens as they delete another one from ${from} stays open`, async ({
		page
	}) => {
		const tasks = await holdTasks(page, CLOSING);
		await openBoard(page, from === 'the list' ? '/shifts' : SHIFT, YARD);
		if (from === 'the list')
			await page.getByRole('link', { name: 'Paint', exact: true }).first().click();
		await button(page, 'Archive').click();
		await button(page, 'Delete').click();
		await standsStill(page);
		await button(page, 'Delete shift').click();
		await expect(page.locator(CLOSING)).toHaveCount(1);
		await closeLine(page);
		await page.getByRole('link', { name: 'North', exact: true }).press('Enter');
		await tasks.release();
		await expect(surface(page, /^Delete/)).toHaveCount(0);
		await drawn(page);
		await openLine(page);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('North');
		await drawn(page);
		await expect(page).toHaveURL(/\/bays\/a$/);
	});

test('a link that a person presses as the form of a deleted record closes leads to its page', async ({
	page
}) => {
	const tasks = await holdTasks(page, CLOSING);
	await openBoard(page, `${SHIFT}/edit`, YARD);
	await firstFocus(page);
	await standsStill(page);
	await page.evaluate(() => window.yard.removeForGood());
	await expect(page.getByRole('heading', { name: 'Shift not found' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.locator(CLOSING)).toHaveCount(1);
	await page
		.getByRole('navigation')
		.getByRole('link', { name: 'Bays', exact: true })
		.press('Enter');
	await tasks.release();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bays');
	await drawn(page);
	await expect(page).toHaveURL(/\/bays$/);
	await expect(surface(page, /./)).toHaveCount(0);
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shifts');
});

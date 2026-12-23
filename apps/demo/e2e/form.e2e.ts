import { expect, type Locator, type Page } from '@playwright/test';
import { toInput } from '../src/bookings/format.ts';
import type { Booking } from '../src/booking.ts';
import { open, set, test } from './demo.ts';

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 1024, height: 800 };
const DESKTOP = { width: 1440, height: 900 };
const HOUR = 3_600_000;

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const withStatus = (status: Booking['status']) =>
	few.bookings.find((booking) => booking.status === status) as Booking;
const target = few.bookings[0] as Booking;
const requested = withStatus('requested');
const confirmed = withStatus('confirmed');
const nameOf = (
	records: ReadonlyArray<{ readonly id: string; readonly name: string }>,
	id: string
) => records.find((record) => record.id === id)?.name ?? '';
const free = target.end + HOUR;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const form = (page: Page) => page.getByRole('dialog', { name: /^(New booking|Edit BK-)/ });
const picker = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const shape = (page: Page) =>
	page.getByRole('dialog', { name: /^(Confirm|Decline|Cancel|Remove) BK-/ });
const question = (page: Page) => page.getByRole('alertdialog');
const start = (page: Page) => page.getByLabel('Start');
const end = (page: Page) => page.getByLabel('End');
const reason = (page: Page) => page.getByLabel('Reason');
const code = (page: Page) => page.getByLabel('Code (optional)');
const offsets = (page: Page) =>
	page.locator('[data-scroll]').evaluateAll((nodes) => nodes.map((node) => node.scrollTop));

const choose = async (page: Page, name: string, option: string) => {
	await picker(page, name).click();
	await page.getByRole('option', { name: option }).click();
	await expect(page.getByRole('option')).toHaveCount(0);
};

const fill = async (page: Page, from: number) => {
	await choose(page, 'Room', nameOf(set.rooms, target.roomId));
	await choose(page, 'Person', nameOf(set.persons, '2'));
	await choose(page, 'Team', nameOf(set.teams, '3'));
	await start(page).fill(toInput(from));
	await end(page).fill(toInput(from + HOUR));
	await reason(page).fill('Quarterly review');
};

const expectFilled = async (page: Page, from: number) => {
	await expect(picker(page, 'Room')).toHaveText(nameOf(set.rooms, target.roomId));
	await expect(picker(page, 'Person')).toContainText(nameOf(set.persons, '2'));
	await expect(picker(page, 'Team')).toHaveText(nameOf(set.teams, '3'));
	await expect(start(page)).toHaveValue(toInput(from));
	await expect(end(page)).toHaveValue(toInput(from + HOUR));
	await expect(code(page)).toHaveValue('EVENT-7');
	await expect(reason(page)).toHaveValue('Quarterly review');
};

test('the keyboard alone creates a booking', async ({ page, start: serve }) => {
	await open(page, await serve(few));
	await expect(heading(page)).toHaveText('Bookings');
	const { keyboard } = page;
	const tabTo = async (control: Locator) => {
		for (let presses = 0; presses < 30; presses += 1) {
			if (await control.evaluate((node) => node === document.activeElement)) return;
			await keyboard.press('Tab');
		}
		await expect(control).toBeFocused();
	};
	const pick = async (name: string, text: string) => {
		await tabTo(picker(page, name));
		await keyboard.press('Enter');
		await expect(picker(page, `Search ${name.toLowerCase()}`)).toBeFocused();
		await keyboard.type(text);
		await keyboard.press('Enter');
		await expect(page.getByRole('option')).toHaveCount(0);
		await expect(picker(page, name)).toBeFocused();
	};
	const typeTime = async (control: Locator, keys: readonly string[]) => {
		await tabTo(control);
		for (const key of keys) await keyboard.type(key);
	};

	await tabTo(button(page, 'New booking'));
	await keyboard.press('Enter');
	await expect(form(page)).toBeInViewport({ ratio: 1 });
	await expect(picker(page, 'Room')).toBeFocused();
	await keyboard.press('Enter');
	await keyboard.type('zzz');
	await expect(page.getByText('No matches.')).toBeVisible();
	await keyboard.press('Enter');
	await keyboard.press('Escape');
	await pick('Room', 'amber stu');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await pick('Person', 'brisa ash');
	await tabTo(picker(page, 'Team'));
	await keyboard.press('Enter');
	await expect(page.getByRole('option').first()).toBeVisible();
	await keyboard.press('ArrowDown');
	await keyboard.press('Enter');
	await typeTime(start(page), ['03', '05', '2027']);
	await keyboard.press('ArrowRight');
	for (const key of ['02', '30', 'P']) await keyboard.type(key);
	await typeTime(end(page), ['03', '05', '2027']);
	await keyboard.press('ArrowRight');
	for (const key of ['04', '00', 'P']) await keyboard.type(key);
	await tabTo(reason(page));
	await keyboard.type('Quarterly review');
	await tabTo(button(page, 'Create booking'));
	await keyboard.press('Enter');
	await expect(form(page)).toHaveCount(0);
	await expect(button(page, 'New booking')).toBeFocused();
	const row = page.getByRole('row').filter({ hasText: 'BK-9' });
	await expect(row).toContainText('Amber Studio');
	await expect(row).toContainText('Brisa Ashdown');
	await expect(row).toContainText('Mar 5, 2027, 2:30 PM');
});

test('after an action whose button is gone, the focus stands on the heading', async ({
	page,
	start: serve
}) => {
	const demo = await serve(few);
	const act = async (name: string, submit: string) => {
		await button(page, name).focus();
		await page.keyboard.press('Enter');
		if (name === 'Decline') await reason(page).fill('The heating is broken.');
		await button(page, submit).last().click();
		await expect(shape(page)).toHaveCount(0);
		await expect(heading(page)).toBeFocused();
	};
	await open(page, demo, { path: `/bookings/${requested.id}` });
	await act('Confirm', 'Confirm booking');
	await act('Cancel booking', 'Cancel booking');
	const second = few.bookings.filter(({ status }) => status === 'requested')[1] as Booking;
	await page.goto(`http://localhost/bookings/${second.id}`);
	await act('Decline', 'Decline booking');
	await act('Remove', 'Remove booking');
	await expect(heading(page)).toHaveText('Bookings');
	await expect(heading(page)).toBeFocused();
});

test('an answer leaves the focus where the person has moved it meanwhile', async ({
	page,
	start: serve
}) => {
	await page.setViewportSize(DESKTOP);
	await open(page, await serve(few), { path: `/bookings/${requested.id}` });
	const answer = Promise.withResolvers<void>();
	await page.route('**/api/', async (route) => {
		if (route.request().postData()?.includes('"tag":"DeclineBooking"')) await answer.promise;
		await route.fallback();
	});
	await button(page, 'Decline').click();
	await reason(page).fill('The heating is broken.');
	await button(page, 'Decline booking').click();
	const toggle = button(page, 'Toggle sidebar');
	await toggle.focus();
	answer.resolve();
	await expect(button(page, 'Edit')).toBeVisible();
	await expect(shape(page)).toHaveCount(0);
	await page.waitForTimeout(300);
	await expect(toggle).toBeFocused();
});

test('after Remove in the list, the focus stands on the row that took its place', async ({
	page,
	start: serve
}) => {
	await open(page, await serve(few));
	const remove = async (from: string) => {
		await button(page, `Actions for ${from}`).click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		await button(page, 'Remove booking').click();
		await expect(page.getByRole('link', { name: from, exact: true })).toHaveCount(0);
		await expect(shape(page)).toHaveCount(0);
	};
	const menu = button(page, 'Actions for BK-4');
	await menu.click();
	await page.getByRole('menuitem', { name: 'Confirm' }).click();
	await button(page, 'Confirm booking').click();
	await expect(shape(page)).toHaveCount(0);
	await expect(menu).toBeFocused();
	await remove('BK-3');
	await expect(page.getByRole('link', { name: 'BK-4', exact: true })).toBeFocused();
	await remove('BK-8');
	await expect(page.getByRole('link', { name: 'BK-7', exact: true })).toBeFocused();
});

test('a row that leaves the filter after its change passes the focus on', async ({
	page,
	start: serve
}) => {
	await open(page, await serve(few), { path: '/bookings?status=requested' });
	const menu = button(page, 'Actions for BK-4');
	await menu.click();
	await page.getByRole('menuitem', { name: 'Confirm' }).click();
	const reload = Promise.withResolvers<void>();
	await page.route('**/api/', async (route) => {
		if (route.request().postData()?.includes('"tag":"BookingPage"')) await reload.promise;
		await route.fallback();
	});
	await button(page, 'Confirm booking').click();
	await expect(shape(page)).toHaveCount(0);
	await expect(menu).toBeFocused();
	reload.resolve();
	await expect(page.getByRole('link', { name: 'BK-4', exact: true })).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'BK-6', exact: true })).toBeFocused();
});

test('after a failed check, the focus stands on the first input with an error', async ({
	page,
	start: serve
}) => {
	const demo = await serve(few);
	await open(page, demo, { path: `/bookings/${requested.id}` });
	await button(page, 'Decline').click();
	await button(page, 'Decline booking').click();
	await expect(reason(page)).toBeFocused();
	await page.keyboard.press('Escape');

	await page.goto('http://localhost/bookings/new');
	await choose(page, 'Room', nameOf(set.rooms, target.roomId));
	await button(page, 'Create booking').click();
	await expect(picker(page, 'Person')).toBeFocused();
	await fill(page, target.start);
	await button(page, 'Create booking').click();
	await expect(page.getByRole('alert')).toHaveText(/^The room is occupied on /);
	await expect(start(page)).toBeFocused();
	await expect(button(page, 'Create booking')).toBeEnabled();
	await start(page).fill(toInput(free));
	await end(page).fill(toInput(free + HOUR));
	await button(page, 'Create booking').click();
	await expect(form(page)).toHaveCount(0);
	await expect(heading(page)).toBeFocused();
});

test('a toast names what happened inside a live region that was there before', async ({
	page,
	start: serve
}) => {
	await open(page, await serve(few), { path: `/bookings/${requested.id}` });
	await expect(heading(page)).toHaveText(requested.code);
	const region = page.locator('[aria-live=polite][data-slot=toaster]');
	await expect(region).toHaveCount(1);
	await region.evaluate((node) => Object.assign(window, { region: node }));
	await button(page, 'Confirm').click();
	await button(page, 'Confirm booking').click();
	await expect(region.getByText(`${requested.code} confirmed`)).toBeVisible();
	expect(await region.evaluate((node) => node === Reflect.get(window, 'region'))).toBe(true);

	await page.goto('http://localhost/bookings/new');
	await fill(page, free);
	await page.getByRole('checkbox', { name: 'Create another' }).click();
	await button(page, 'Create booking').click();
	await expect(region.getByText('BK-9 created')).toBeVisible();
	await expect(form(page)).toBeVisible();
	expect(await region.evaluate((node) => node.closest('[inert], [aria-hidden=true]'))).toBeNull();
	await expect(picker(page, 'Room')).toBeFocused();
	await expect(picker(page, 'Room')).toHaveText('Choose a room');
});

test('one part of a time is typed anew without losing the others', async ({ page, full }) => {
	await open(page, full, { path: `/bookings/${target.id}/edit` });
	await expect(end(page)).toHaveValue(toInput(target.end));
	await end(page).focus();
	await page.keyboard.press('Backspace');
	await expect(end(page)).toHaveValue('');
	await page.keyboard.type('03');
	await expect(end(page)).toHaveValue(toInput(target.end).replace(/-\d\d-/, '-03-'));
});

test('a change of the window across 768 px keeps every input', async ({ page, full }) => {
	await page.setViewportSize(DESKTOP);
	await open(page, full, { path: '/bookings/new' });
	await fill(page, free);
	await code(page).fill('EVENT-7');
	for (const [viewport, slot] of [
		[PHONE, 'drawer-content'],
		[TABLET, 'dialog-content'],
		[PHONE, 'drawer-content'],
		[DESKTOP, 'dialog-content']
	] as const) {
		await page.setViewportSize(viewport);
		await expect(page.locator(`[data-slot=${slot}]`)).toBeVisible();
		await expectFilled(page, free);
	}
});

test('a link to the form opens it over its booking, and Back asks before input is lost', async ({
	page,
	full
}) => {
	await open(page, full);
	await expect(heading(page)).toHaveText('Bookings');
	await page.goto(`http://localhost/bookings/${confirmed.id}/edit`);
	await expect(heading(page)).toHaveText(confirmed.code);
	await expect(form(page)).toBeVisible();
	await expect(page).toHaveTitle(`Edit ${confirmed.code} - Admin Panel`);
	await expect(picker(page, 'Person')).toBeFocused();
	await button(page, 'Cancel').click();
	await expect(form(page)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/bookings/${confirmed.id}$`));
	await expect(heading(page)).toBeFocused();

	await button(page, 'Edit').click();
	await reason(page).fill('Another reason');
	await page.goBack();
	await expect(question(page)).toBeVisible();
	await button(page, 'Keep editing').click();
	await expect(reason(page)).toHaveValue('Another reason');
	await page.keyboard.press('Escape');
	await button(page, 'Discard').click();
	await expect(form(page)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/bookings/${confirmed.id}$`));
	await expect(button(page, 'Edit')).toBeFocused();
	await expect(heading(page)).toHaveText(confirmed.code);
});

test('every way out of a form leaves its address, also while the browser draws slowly', async ({
	page,
	full
}) => {
	await page.addInitScript(() => {
		window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 100);
	});
	await open(page, full);
	const leave = async (how: string) => {
		await button(page, how).last().click();
		await expect(form(page)).toHaveCount(0);
		await expect(page).toHaveURL(/\/bookings$/);
	};
	await button(page, 'New booking').click();
	await leave('Cancel');
	await button(page, 'New booking').click();
	await reason(page).fill('Quarterly review');
	await page.goBack();
	await expect(question(page)).toBeVisible();
	await leave('Discard');
	await button(page, 'New booking').click();
	await fill(page, free + 24 * HOUR);
	await leave('Create booking');
	await page.goto(`http://localhost/bookings/${target.id}/edit`);
	await reason(page).fill('Quarterly review');
	await button(page, 'Save').click();
	await expect(page).toHaveURL(new RegExp(`/bookings/${target.id}$`));
	await expect(heading(page)).toBeFocused();
});

test('a form over the list keeps its filter and both scroll offsets', async ({ page, full }) => {
	await page.setViewportSize({ width: 1280, height: 480 });
	await open(page, full, { path: '/bookings?status=confirmed' });
	const row = page.getByRole('row').nth(12);
	await row.scrollIntoViewIfNeeded();
	await page.locator('[data-scroll=content]').evaluate((node) => node.scrollTo(0, 60));
	await expect.poll(async () => (await offsets(page))[1]).toBeGreaterThan(0);
	const before = await offsets(page);
	const first = await page.getByRole('row').nth(1).textContent();
	await row.getByRole('button', { name: /^Actions for/ }).focus();
	await page.keyboard.press('Enter');
	await page.getByRole('menuitem', { name: 'Edit' }).click();
	await expect(form(page)).toBeVisible();
	await expect(page.locator('[data-slot=select-value]').first()).toHaveText('Confirmed');
	expect(await offsets(page)).toEqual(before);
	await page.keyboard.press('Escape');
	await expect(form(page)).toHaveCount(0);
	await expect(page).toHaveURL(/\/bookings\?status=confirmed$/);
	expect(await offsets(page)).toEqual(before);
	expect(await page.getByRole('row').nth(1).textContent()).toBe(first);
});

test('on a phone the sheet scrolls its inputs alone, and the pickers work by touch', async ({
	browser,
	full
}) => {
	const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await open(page, full, { path: '/bookings' });
	await button(page, 'New booking').tap();
	const sheet = page.locator('[data-slot=drawer-content]');
	await expect(sheet).toBeInViewport({ ratio: 1 });
	expect((await sheet.boundingBox())?.height).toBeLessThanOrEqual(PHONE.height * 0.8);
	await picker(page, 'Person').tap();
	await page.getByRole('combobox', { name: 'Search person' }).fill('brisa ash');
	await page.getByRole('option', { name: 'Brisa Ashdown' }).tap();
	await expect(picker(page, 'Person')).toContainText('Brisa Ashdown');
	await reason(page).scrollIntoViewIfNeeded();
	await expect(button(page, 'Create booking')).toBeInViewport({ ratio: 1 });
	await expect(form(page).getByRole('heading')).toBeInViewport({ ratio: 1 });
	for (const control of [start(page), code(page), reason(page)])
		expect(await control.evaluate((node) => getComputedStyle(node).fontSize)).toBe('16px');
	await context.close();
});

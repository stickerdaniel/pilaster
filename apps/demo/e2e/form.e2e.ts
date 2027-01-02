import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import * as Latch from 'effect/Latch';
import { toInput } from '../src/bookings/format.ts';
import type { Booking } from '../src/booking.ts';
import type { TeamBooking } from '../src/fixtures.ts';
import {
	firstFocus,
	holdTasks,
	open,
	set,
	standsStill,
	tabTo,
	test,
	visit,
	write
} from './demo.ts';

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
const grouped = few.bookings[1] as TeamBooking;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const form = (page: Page) => page.getByRole('dialog', { name: /^(New booking|Edit BK-)/ });
const picker = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const shape = (page: Page) =>
	page.getByRole('dialog', { name: /^(Confirm|Decline|Cancel|Remove) BK-/ });
const question = (page: Page) => page.getByRole('alertdialog');
const start = (page: Page) => page.getByLabel('Start');
const end = (page: Page) => page.locator('input').and(page.getByLabel('End'));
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
	await write(reason(page), 'Quarterly review');
};

const typeParts = async (page: Page, browser: string, parts: readonly string[]) => {
	const movesOnAfter = (part: string) =>
		browser === 'firefox' || (browser === 'chromium' && part.length < 4);
	for (const part of parts) {
		await page.keyboard.type(part);
		if (!movesOnAfter(part)) await page.keyboard.press('ArrowRight');
	}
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

test('the keyboard alone creates a booking', async ({ page, start: serve, browserName }) => {
	await open(page, await serve(few));
	await expect(heading(page)).toHaveText('Bookings');
	const { keyboard } = page;
	const pick = async (name: string, text: string) => {
		await tabTo(picker(page, name));
		await keyboard.press('Enter');
		await expect(picker(page, `Search ${name.toLowerCase()}`)).toBeFocused();
		await keyboard.type(text);
		await keyboard.press('Enter');
		await expect(page.getByRole('option')).toHaveCount(0);
		await expect(picker(page, name)).toBeFocused();
	};
	const typeTime = async (control: Locator, parts: readonly string[]) => {
		await tabTo(control);
		await typeParts(page, browserName, parts);
	};

	await tabTo(button(page, 'New booking'));
	await keyboard.press('Enter');
	await expect(form(page)).toBeInViewport({ ratio: 1 });
	await expect(picker(page, 'Room')).toBeFocused();
	await keyboard.press('Enter');
	await keyboard.type('zzz');
	await expect(page.getByText('No matches.')).toBeVisible();
	await keyboard.press('Escape');
	await expect(picker(page, 'Search room')).toHaveCount(0);
	await expect(picker(page, 'Room')).toBeFocused();
	await pick('Room', 'amber stu');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await pick('Person', 'brisa ash');
	await tabTo(picker(page, 'Team'));
	await keyboard.press('Enter');
	await expect(page.getByRole('option').first()).toBeVisible();
	await keyboard.press('ArrowDown');
	await keyboard.press('Enter');
	await typeTime(start(page), ['03', '05', '2027', '02', '30', 'P']);
	await typeTime(end(page), ['03', '05', '2027', '04', '00', 'P']);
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
		if (name === 'Decline') await write(reason(page), 'The heating is broken.');
		await button(page, submit).last().click();
		await expect(shape(page)).toHaveCount(0);
		await expect(heading(page)).toBeFocused();
	};
	await open(page, demo, { path: `/bookings/${requested.id}` });
	await act('Confirm', 'Confirm booking');
	await act('Cancel booking', 'Cancel booking');
	const second = few.bookings.filter(({ status }) => status === 'requested')[1] as Booking;
	await visit(page, `/bookings/${second.id}`);
	await act('Decline', 'Decline booking');
	await act('Remove', 'Remove booking');
	await expect(heading(page)).toHaveText('Bookings');
	await expect(heading(page)).toBeFocused();
});

test('an answer leaves the focus where the person has moved it meanwhile', async ({
	page,
	start: serve
}) => {
	await page.clock.install();
	await page.setViewportSize(DESKTOP);
	await open(page, await serve(few), { path: `/bookings/${requested.id}` });
	const answer = Promise.withResolvers<void>();
	await page.route('**/api/', async (route) => {
		if (route.request().postData()?.includes('"tag":"DeclineBooking"')) await answer.promise;
		await route.fallback();
	});
	await button(page, 'Decline').click();
	await write(reason(page), 'The heating is broken.');
	await button(page, 'Decline booking').click();
	const toggle = button(page, 'Toggle sidebar');
	await toggle.focus();
	answer.resolve();
	await expect(button(page, 'Edit')).toBeVisible();
	await expect(shape(page)).toHaveCount(0);
	await page.clock.runFor(10_000);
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

	await visit(page, '/bookings/new');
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

	await visit(page, '/bookings/new');
	await fill(page, free);
	await page.getByRole('checkbox', { name: 'Create another' }).click();
	await button(page, 'Create booking').click();
	await expect(region.getByText('BK-9 created')).toBeVisible();
	await expect(form(page)).toBeVisible();
	expect(await region.evaluate((node) => node.closest('[inert], [aria-hidden=true]'))).toBeNull();
	await expect(picker(page, 'Room')).toBeFocused();
	await expect(picker(page, 'Room')).toHaveText('Choose a room');
});

const PANEL = '[data-slot$=-content]:has(form)';

const drawnIn = (page: Page) =>
	page.locator(PANEL).evaluate((panel) => {
		for (const fade of panel.getAnimations()) fade.currentTime = 0;
		const { top } = panel.getBoundingClientRect();
		const parts = [...panel.querySelectorAll('form :is(h2, label, button, input, textarea, p)')]
			.filter((part) => part.checkVisibility({ visibilityProperty: true }))
			.map((part) => {
				const box = part.getBoundingClientRect();
				const text = 'value' in part && part.value ? part.value : part.textContent;
				return { text, top: box.top - top, height: box.height };
			});
		return [{ text: '', top: 0, height: (panel as HTMLElement).offsetHeight }, ...parts];
	});

const inPlace = (parts: Awaited<ReturnType<typeof drawnIn>>) =>
	parts.map(({ text, top, height }) => ({
		text,
		top: expect.closeTo(top, 0),
		height: expect.closeTo(height, 0)
	}));

const longer = (page: Page) => end(page).fill(toInput(grouped.end + HOUR));
const reworded = (page: Page) => write(reason(page), 'Quarterly review');
const EDIT = `/bookings/${grouped.id}/edit`;
const NEW = '/bookings/new';
const CLOSINGS = [
	{ shape: 'docked panel', viewport: DESKTOP, path: EDIT, change: longer, click: 'Save' },
	{ shape: 'docked panel', viewport: DESKTOP, path: EDIT, change: reworded, click: 'Discard' },
	{ shape: 'docked panel', viewport: DESKTOP, path: EDIT, click: 'Cancel', waits: true },
	{ shape: 'side panel', viewport: DESKTOP, path: NEW, change: fill, click: 'Create booking' },
	{ shape: 'side panel', viewport: TABLET, path: EDIT, change: longer, click: 'Save' },
	{ shape: 'side panel', viewport: TABLET, path: EDIT, change: reworded, click: 'Discard' },
	{ shape: 'bottom sheet', viewport: PHONE, path: NEW, change: fill, click: 'Create booking' },
	{ shape: 'bottom sheet', viewport: PHONE, path: EDIT, change: longer, click: 'Save' },
	{ shape: 'bottom sheet', viewport: PHONE, path: EDIT, click: 'Escape' }
];

for (const shape of ['docked panel', 'side panel', 'bottom sheet'])
	test(`until the ${shape} is gone, a closing form keeps its texts and places`, async ({
		page,
		start: serve
	}) => {
		await page.setViewportSize(DESKTOP);
		const { settled } = await open(page, await serve(few));
		let answer = Promise.withResolvers<void>();
		let held = /^$/;
		await page.route('**/api/', async (route) => {
			if (held.test(route.request().postData() ?? '')) await answer.promise;
			await route.fallback();
		});
		for (const closing of CLOSINGS.filter((closing) => closing.shape === shape)) {
			const { viewport, path, change, click, waits } = closing;
			answer = Promise.withResolvers();
			held = waits ? /"BookingOptions"/ : /"(Submit|Change)Booking"/;
			await page.setViewportSize(viewport);
			await visit(page, `${path}`);
			if (path === EDIT) await expect(picker(page, 'Person')).toContainText('Brisa Ashdown');
			if (path === EDIT && !waits)
				await expect(page.getByText('3 teams to choose from')).toBeVisible();
			await change?.(page, free);
			await expect(page.locator(`${PANEL}[data-starting-style]`)).toHaveCount(0);
			await page.locator(PANEL).evaluate(async (panel) => {
				await Promise.all(panel.getAnimations().map(({ finished }) => finished));
				(panel as HTMLElement).style.transitionDuration = '600s';
			});
			const last = () =>
				click === 'Escape' ? page.keyboard.press(click) : button(page, click).click();
			const sends = click === 'Save' || click === 'Create booking';
			if (click === 'Discard' && shape === 'docked panel')
				await page.getByRole('link', { name: 'Bookings' }).first().click();
			else if (click === 'Discard') await page.keyboard.press('Escape');
			if (sends) await last();
			const before = inPlace(await drawnIn(page));
			if (!sends) await last();
			answer.resolve();

			await expect(page.locator(`${PANEL}[data-ending-style]`)).toHaveCount(1);
			expect(await drawnIn(page), `${click}, at once`).toEqual(before);
			await expect(page).not.toHaveURL(/\/(new|edit)$/);
			if (click === 'Create booking')
				await expect(page.locator('tbody tr')).toHaveCount(few.bookings.length + 1);
			if (click === 'Save')
				await expect(page.locator('ol li', { hasText: 'changed to' })).toHaveCount(1);
			await settled();
			expect(await drawnIn(page), `${click}, with the new data behind it`).toEqual(before);
		}
	});

test('while a field is edited, the fields below move once at most', async ({
	page,
	start: serve
}) => {
	const long = { ...grouped, code: `EVENT-7 ${'with a long name '.repeat(4)}` };
	await page.setViewportSize(DESKTOP);
	await open(page, await serve({ ...few, bookings: [long] }), { path: EDIT });
	await expect(page.getByText('3 teams to choose from')).toBeVisible();
	const note = page.getByText(/^Was /);
	const placeOf = (below: Locator) =>
		below.evaluate(async (node) => {
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
			const first = node.closest('form')?.querySelector('label');
			return node.getBoundingClientRect().top - (first?.getBoundingClientRect().top ?? 0);
		});
	const places = async (
		below: Locator,
		steps: ReadonlyArray<{ readonly step: () => Promise<void>; readonly notes: number }>
	) => {
		const all = [await placeOf(below)];
		for (const { step, notes } of steps) {
			await step();
			await expect(note.filter({ visible: true })).toHaveCount(notes);
			all.push(await placeOf(below));
		}
		return all;
	};
	const once = ([before, first, ...later]: number[]) => {
		expect(first).toBeGreaterThan(before ?? 0);
		expect(new Set(later)).toEqual(new Set([first]));
	};
	const press = (key: string) => () => page.keyboard.press(key);

	await firstFocus(page);
	await end(page).focus();
	once(
		await places(code(page), [
			{ step: press('ArrowUp'), notes: 1 },
			{ step: press('ArrowDown'), notes: 0 },
			{ step: press('Backspace'), notes: 1 },
			{ step: press('ArrowUp'), notes: 1 },
			{ step: () => end(page).fill(toInput(grouped.end)), notes: 0 }
		])
	);
	const besideOtherNote = await places(reason(page), [
		{ step: () => code(page).fill('EVENT-8'), notes: 1 },
		{ step: () => code(page).fill(long.code), notes: 0 }
	]);
	expect(new Set(besideOtherNote).size).toBe(1);
	const pick = (person: string) => () => choose(page, 'Person', nameOf(set.persons, person));
	once(
		await places(start(page), [
			{ step: pick('1'), notes: 2 },
			{ step: pick(grouped.personId), notes: 0 },
			{ step: () => choose(page, 'Team', nameOf(set.teams, '2')), notes: 1 },
			{ step: () => choose(page, 'Team', nameOf(set.teams, grouped.teamId)), notes: 0 },
			{ step: pick('3'), notes: 1 },
			{ step: pick('1'), notes: 2 }
		])
	);
});

test('one part of a time is typed anew without losing the others', async ({ page, full }) => {
	await open(page, full, { path: `/bookings/${target.id}/edit` });
	await expect(end(page)).toHaveValue(toInput(target.end));
	await firstFocus(page);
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
	await visit(page, `/bookings/${confirmed.id}/edit`);
	await expect(heading(page)).toHaveText(confirmed.code);
	await expect(form(page)).toBeVisible();
	await expect(page).toHaveTitle(`Edit ${confirmed.code} - Pilaster admin`);
	await expect(picker(page, 'Room')).toBeFocused();
	await button(page, 'Cancel').click();
	await expect(form(page)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/bookings/${confirmed.id}$`));
	await expect(heading(page)).toBeFocused();

	await button(page, 'Edit').click();
	await write(reason(page), 'Another reason');
	await page.goBack();
	await expect(question(page)).toBeVisible();
	await button(page, 'Keep editing').click();
	await expect(question(page)).toHaveCount(0);
	await expect(reason(page)).toHaveValue('Another reason');
	await page.keyboard.press('Escape');
	await button(page, 'Discard').click();
	await expect(form(page)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/bookings/${confirmed.id}$`));
	await expect(button(page, 'Edit')).toBeFocused();
	await expect(heading(page)).toHaveText(confirmed.code);
});

const EXITS = {
	Back: (page: Page) => page.goBack(),
	'a link': (page: Page) => page.getByRole('link', { name: 'Bookings' }).first().click(),
	'a reload': (page: Page) => page.evaluate(() => location.reload()),
	'a click beside it': (page: Page) => page.mouse.click(200, 400)
};

for (const [way, leave] of Object.entries(EXITS))
	test(`${way} right after typing asks first, also while the app has not run its next task`, async ({
		page,
		full
	}) => {
		await page.addInitScript(() => {
			const { scheduler } = window as unknown as {
				scheduler?: { postTask: (task: () => void, options: object) => Promise<void> };
			};
			let gate = Promise.withResolvers<void>();
			gate.resolve();
			if (scheduler) {
				const post = scheduler.postTask.bind(scheduler);
				scheduler.postTask = (task, options) => gate.promise.then(() => post(task, options));
			}
			Object.assign(window, {
				holdTasks: () => (gate = Promise.withResolvers()),
				runTasks: () => gate.resolve()
			});
		});
		for (const [booking, name] of [
			[confirmed, 'Edit'],
			[requested, 'Decline']
		] as const) {
			await page.setViewportSize(DESKTOP);
			await open(page, full);
			await page.getByRole('link', { name: booking.code, exact: true }).click();
			await button(page, name).click();
			if (way === 'a click beside it') await page.setViewportSize(TABLET);
			await expect(page.locator(PANEL)).toBeInViewport({ ratio: 1 });
			await standsStill(page);
			await reason(page).focus();
			const address = page.url();
			await page.evaluate(() => void Reflect.get(window, 'holdTasks')());
			await page.keyboard.press('x');
			const typed = await reason(page).inputValue();
			if (way === 'a reload') {
				const warning = page.waitForEvent('dialog');
				const left = leave(page);
				expect((await warning).type()).toBe('beforeunload');
				await (await warning).dismiss();
				await left;
			} else {
				await leave(page);
				await page.evaluate(() => Reflect.get(window, 'runTasks')());
				await expect(question(page)).toBeVisible();
			}
			await expect(reason(page)).toHaveValue(typed);
			await expect(page).toHaveURL(address);
		}
	});

test('every way out of a form leaves its address, also while the browser draws slowly', async ({
	page,
	start: serve
}) => {
	await page.addInitScript(() => {
		window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 100);
	});
	await open(page, await serve(few));
	const leave = async (how: string) => {
		await expect(form(page)).toBeInViewport({ ratio: 1 });
		await button(page, how).last().click();
		await expect(form(page)).toHaveCount(0);
		await expect(page).toHaveURL(/\/bookings$/);
	};
	await button(page, 'New booking').click();
	await leave('Cancel');
	await button(page, 'New booking').click();
	await write(reason(page), 'Quarterly review');
	await page.goBack();
	await expect(question(page)).toBeVisible();
	await leave('Discard');
	await button(page, 'New booking').click();
	await fill(page, free + 24 * HOUR);
	await leave('Create booking');
	await visit(page, `/bookings/${target.id}/edit`);
	await write(reason(page), 'Quarterly review');
	await button(page, 'Save').click();
	await expect(page).toHaveURL(new RegExp(`/bookings/${target.id}$`));
	await expect(heading(page)).toBeFocused();
});

test('Escape right after a form opened gives the focus back to its button, also while the browser draws slowly', async ({
	page,
	full
}) => {
	await page.addInitScript(() => {
		window.requestAnimationFrame = (draw) => window.setTimeout(() => draw(performance.now()), 300);
	});
	await open(page, full);
	const entered = page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				addEventListener('focusin', ({ target }) => {
					if (target instanceof Element && target.closest('[role=dialog]')) resolve();
				})
			)
	);
	await button(page, 'New booking').click();
	await entered;
	await page.keyboard.press('Escape');
	await expect(form(page)).toHaveCount(0);
	await expect(button(page, 'New booking')).toBeFocused();
});

const CLOSING = '[role=dialog][data-ending-style]';

test('a person opens a form again while it closes after they saved it', async ({ page, full }) => {
	const tasks = await holdTasks(page, CLOSING);
	await open(page, full, { path: `/bookings/${requested.id}/edit` });
	await firstFocus(page);
	await write(reason(page), 'Quarterly review');
	await button(page, 'Save').click();
	await expect(page.locator(CLOSING)).toHaveCount(1);
	await button(page, 'Edit').press('Enter');
	await tasks.release();
	await expect(page.locator(CLOSING)).toHaveCount(0);
	await firstFocus(page);
	await write(reason(page), 'Monthly review');
	await button(page, 'Save').click();
	await expect(form(page)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/bookings/${requested.id}$`));
	await expect(page.getByText('Monthly review')).not.toHaveCount(0);
});

test('a form over the list keeps its filter and both scroll offsets', async ({ page, full }) => {
	await page.setViewportSize({ width: 1280, height: 480 });
	await open(page, full, { path: '/bookings?status=confirmed' });
	await expect(page.getByRole('row').nth(1)).toContainText('BK-');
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
	await expect(page.locator('[data-slot=filter-chip]')).toHaveText('Status: Confirmed');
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

for (const path of ['/locations/new', '/parts/new', `/repairs/${set.repairs[0]?.id}/edit`])
	test(`a phone stays at its zoom in each field of ${path.split('/')[1]}`, async ({
		page,
		start: serve
	}) => {
		await page.setViewportSize(PHONE);
		const { settled } = await open(page, await serve(few), { path });
		await settled();
		const sizes = await page
			.getByRole('main')
			.locator('input:not([type=checkbox], [type=file]), textarea, select')
			.evaluateAll((fields) =>
				fields.map((field) => Number.parseFloat(getComputedStyle(field).fontSize))
			);
		expect(sizes.length).toBeGreaterThan(2);
		expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
	});

test('one digit too many in the year keeps the form, and the corrected date is saved', async ({
	page,
	start: serve,
	browserName
}) => {
	test.skip(browserName === 'firefox', 'Firefox takes no fifth digit in the year');
	await open(page, await serve(few), { path: `/bookings/${target.id}/edit` });
	await write(reason(page), 'Pitch rehearsal');
	await end(page).click({ position: { x: 20, y: 10 } });
	await typeParts(page, browserName, ['01', '04', '20277']);
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText('Enter a date with a four-digit year.');
	await expect(end(page)).toBeFocused();
	await expect(reason(page)).toHaveValue('Pitch rehearsal');
	await end(page).fill(toInput(free));
	await button(page, 'Save').click();
	await expect(form(page)).toHaveCount(0);
	await expect(page.getByText(`${target.code} saved`)).toBeVisible();
});

test('a booking that reaches the list 40 seconds late stands there by itself, and the list says so until then', async ({
	page,
	start: serve
}) => {
	const demo = await serve(few);
	const notice = page.getByText('Saved. The list is not up to date yet.');
	const made = page.getByRole('main').getByRole('row').filter({ hasText: 'BK-9' });
	await page.clock.install();
	await open(page, demo);
	await button(page, 'New booking').click();
	await fill(page, free);
	await Effect.runPromise(Latch.close(demo.rows));
	await button(page, 'Create booking').click();
	await expect(page.getByText('BK-9 created')).toBeVisible();
	await expect(notice).toBeVisible({ timeout: 15_000 });
	await page.clock.runFor(30_000);
	await expect(notice).toBeVisible();
	await expect(made).toHaveCount(0);
	await Effect.runPromise(Latch.open(demo.rows));
	await page.clock.runFor(3000);
	await expect(made).toBeVisible();
	await expect(notice).toHaveCount(0);
});

import { expect, type Locator, type Page, type Request } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { atNow, block, bookedSet, CALENDAR, drawnRooms, drawnWeek, hourOn } from './calendar.ts';
import { holdBack, open, returnToTab, test, type Demo } from './demo.ts';
import { fingerOn } from './finger.ts';

test.use({ timezoneId: 'Europe/Berlin', viewport: { width: 1440, height: 900 } });

const HOUR = 48;
const region = (page: Page) => page.getByRole('region', { name: /^Calendar, / });
const ghost = (page: Page) => page.locator('[data-slot=calendar-ghost]');
const note = (page: Page) => page.getByRole('group', { name: 'Not moved' });
const day = (page: Page, date: string) => page.locator(`[data-column][data-day="${date}"]`);
const room = (page: Page, name: string) => page.locator(`[data-column][data-name="${name}"]`);

const boxOf = async (part: Locator) => {
	const box = await part.boundingBox();
	if (!box) throw new Error('not on the page');
	return box;
};

const start = async (page: Page, demo: Demo, query = '', person?: string) => {
	await atNow(page);
	await open(page, demo, { path: `${CALENDAR}${query}`, ...(person !== undefined && { person }) });
	await expect(region(page)).toBeVisible();
};

const grab = async (page: Page, source: Locator, at: 'middle' | 'end' = 'middle') => {
	await source.scrollIntoViewIfNeeded();
	const { x, y, width, height } = await boxOf(source);
	const point = { x: x + width / 2, y: at === 'end' ? y + height - 2 : y + height / 2 };
	await page.mouse.move(point.x, point.y);
	await page.mouse.down();
	return {
		by: (dx: number, dy: number) => page.mouse.move(point.x + dx, point.y + dy, { steps: 6 }),
		drop: () => page.mouse.up()
	};
};

const planned = (reason: string) => {
	const booking = drawnWeek.bookings.find(
		(each) => each.reason === reason && each.start >= hourOn(0, 0)
	);
	if (!booking) throw new Error(`no booking for ${reason}`);
	return booking;
};
const startOf = async (demo: Demo, reason: string) => {
	const { id } = planned(reason);
	const booking = await Effect.runPromise(demo.client.BookingRecord({ bookingId: id }));
	return booking?.start;
};

test('a person drags a booking to another day and time, and Undo brings it back', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const [column, next] = await Promise.all([
		boxOf(day(page, '2026-12-28')),
		boxOf(day(page, '2026-12-29'))
	]);
	const drag = await grab(page, visitOf);
	await drag.by(next.x - column.x, HOUR + 5);
	await expect(ghost(page)).toHaveText('Client visit1 – 3:30pm');
	await expect(visitOf).toHaveCSS('opacity', '0.5');
	await drag.drop();
	await expect(
		block(page, /^Client visit, .+, Loft, Tuesday, December 29, 1 – 3:30pm$/)
	).toBeFocused();
	await expect(ghost(page)).toHaveCount(0);
	const toast = page.getByText('Moved to Tue, 1 – 3:30pm');
	await expect(toast).toBeVisible();
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(
		block(page, /^Client visit, .+, Loft, Monday, December 28, 12 – 2:30pm$/)
	).toBeVisible();
	await expect(page.getByText('Moved back to Mon, 12 – 2:30pm')).toBeVisible();
	await expect.poll(() => startOf(demo, 'Client visit')).toBe(hourOn(0, 12));
});

test('from the release on the booking stands in its new place in each frame', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const drag = await grab(page, visitOf);
	await drag.by(0, HOUR * 4);
	await expect(ghost(page)).toHaveText('Client visit4 – 6:30pm');
	const wanted = (await boxOf(ghost(page))).y;
	const recorded = await page.evaluateHandle(() => ({
		frames: new Promise<ReadonlyArray<readonly number[]>>((resolve) => {
			const seen: number[][] = [];
			const look = () => {
				const drawn = document.querySelectorAll(
					'[data-day="2026-12-28"] :is([data-slot=calendar-ghost], [data-title="Client visit"]:not([data-moving]))'
				);
				seen.push([...drawn].map((node) => Math.round(node.getBoundingClientRect().top)));
				if (seen.length < 60) requestAnimationFrame(look);
				else resolve(seen);
			};
			addEventListener('pointerup', () => requestAnimationFrame(look), { once: true });
		})
	}));
	await drag.drop();
	const frames = await recorded.evaluate(({ frames }) => frames);
	const places = frames.map((tops) => [...new Set(tops)]);
	expect(places).toEqual(places.map(() => [Math.round(wanted)]));
});

test('Escape during a drag puts the block back, and the click after it opens nothing', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const drag = await grab(page, visitOf);
	await drag.by(0, HOUR * 2);
	await expect(ghost(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(ghost(page)).toHaveCount(0);
	await drag.drop();
	await expect(visitOf).toHaveAccessibleName(
		/^Client visit, .+, Loft, Monday, December 28, 12 – 2:30pm$/
	);
	await expect(page.getByRole('dialog', { name: 'Client visit' })).toHaveCount(0);
});

test('the lower edge changes the end in steps of 15 minutes', async ({ page, start: serve }) => {
	await start(page, await serve(drawnWeek));
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const drag = await grab(page, visitOf, 'end');
	await drag.by(0, HOUR * 0.75 + 4);
	await expect(ghost(page)).toHaveText('Client visit12 – 3:15pm');
	await drag.drop();
	await expect(visitOf).toHaveAccessibleName(
		/^Client visit, .+, Loft, Monday, December 28, 12 – 3:15pm$/
	);
	await expect(page.getByText('Moved to Mon, 12 – 3:15pm')).toBeVisible();
});

test('a day among its rooms takes a booking into another room', async ({ page, start: serve }) => {
	await start(page, await serve(drawnWeek), '?view=day&day=2026-12-28');
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const [from, to] = await Promise.all([boxOf(room(page, 'Loft')), boxOf(room(page, 'Studio'))]);
	const drag = await grab(page, visitOf);
	await drag.by(to.x - from.x, 0);
	await drag.drop();
	await expect(
		block(page, /^Client visit, .+, Studio, Monday, December 28, 12 – 2:30pm$/)
	).toBeFocused();
	await expect(page.getByText('Moved to Mon, 12 – 2:30pm, Studio')).toBeVisible();
});

test('the keys alone move a booking to another day and room and extend it, and each step is said', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	const said = page.locator('[data-slot=calendar-said]');
	await block(page, /^Client visit, .+, Loft/).focus();
	await page.keyboard.press('Space');
	await expect(said).toContainText('Lifted.');
	await page.keyboard.press('ArrowRight');
	await expect(said).toHaveText('Tuesday, December 29, 12 – 2:30pm, Loft');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Shift+ArrowDown');
	await expect(said).toHaveText('Tuesday, December 29, 12:15 – 3pm, Loft');
	await page.keyboard.press('Space');
	const moved = block(page, /^Client visit, .+, Loft, Tuesday, December 29, 12:15 – 3pm$/);
	await expect(moved).toBeFocused();
	await expect(page.getByRole('dialog', { name: 'Client visit' })).toHaveCount(0);
	await expect(page.getByText('Moved to Tue, 12:15 – 3pm')).toBeVisible();

	await page.keyboard.press('d');
	await page.keyboard.press('j');
	const amongRooms = block(page, /^Client visit, .+, Loft, Tuesday/);
	await amongRooms.focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowRight');
	await expect(said).toHaveText('Tuesday, December 29, 12:15 – 3pm, Quiet Room');
	await page.keyboard.press('Escape');
	await expect(said).toHaveText('Put back.');
	await expect(amongRooms).toBeFocused();
	await page.keyboard.press('Space');
	for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key);
	await page.keyboard.press('Enter');
	await expect(block(page, /^Client visit, .+, Workshop, Tuesday/)).toBeFocused();
	await expect(page.getByRole('dialog', { name: 'Client visit' })).toHaveCount(0);
});

test('an occupied time puts the block back and says why at the block', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo, '?view=day&day=2026-12-28');
	const visitOf = block(page, /^Client visit, /);
	const [from, to] = await Promise.all([
		boxOf(room(page, 'Loft')),
		boxOf(room(page, 'Harbor Room'))
	]);
	const drag = await grab(page, visitOf);
	await drag.by(to.x - from.x, 0);
	await drag.drop();
	await expect(note(page).getByRole('alert')).toHaveText(/^The room is occupied on /);
	await expect(visitOf).toHaveAccessibleName(
		/^Client visit, .+, Loft, Monday, December 28, 12 – 2:30pm$/
	);
	await expect(visitOf).toBeFocused();
	await expect(note(page).getByRole('button')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(note(page)).toHaveCount(0);
	await expect(visitOf).toBeFocused();
	expect(await startOf(demo, 'Client visit')).toBe(hourOn(0, 12));
});

test('a booking that somebody changed meanwhile goes back and says so', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await expect(visitOf).toBeVisible();
	const { id, roomId } = planned('Client visit');
	await Effect.runPromise(
		demo.client.ChangeBooking({
			bookingId: id,
			roomId,
			revision: 1,
			changes: { start: hourOn(0, 13), end: hourOn(0, 14) }
		})
	);
	const drag = await grab(page, visitOf);
	await drag.by(0, HOUR * 4);
	await drag.drop();
	await expect(note(page).getByRole('alert')).toBeVisible();
	await expect(visitOf).toHaveAccessibleName(
		/^Client visit, .+, Loft, Monday, December 28, 1 – 2pm$/
	);
	expect(await startOf(demo, 'Client visit')).toBe(hourOn(0, 13));
});

const visitIn = (demo: Demo) =>
	Effect.runPromise(demo.client.BookingRecord({ bookingId: planned('Client visit').id }));
const changeVisit = (demo: Demo, changes: object, revision = 1) => {
	const { id: bookingId, roomId } = planned('Client visit');
	return Effect.runPromise(demo.client.ChangeBooking({ bookingId, roomId, revision, changes }));
};
const EVENING = { start: hourOn(0, 18), end: hourOn(0, 19) };
const press = async (page: Page, ...keys: readonly string[]) => {
	for (const key of keys) await page.keyboard.press(key);
};
const readAgain = async (page: Page) => {
	const read = page.waitForResponse((answer) =>
		Boolean(answer.request().postData()?.includes('"tag":"BookingPage"'))
	);
	await returnToTab(page);
	await read;
};

test('a second move that waits behind a refused one goes back with it', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	await changeVisit(demo, EVENING);
	const saves = await holdBack(page, 'ChangeBooking');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await expect(visitOf).toHaveAccessibleName(/12:15 – 2:45pm$/);
	await expect(visitOf).toBeFocused();
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect(visitOf).toHaveAccessibleName(/12:30 – 3pm$/);
	saves.release();
	await expect(note(page).getByRole('alert')).toHaveText(/changed the time to .* 6:00\sPM/);
	await expect(visitOf).toHaveAccessibleName(/6 – 7pm$/);
	expect(await visitIn(demo)).toMatchObject(EVENING);
});

test('an Undo that waits behind a refused move brings nothing back', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	const weeks = await holdBack(page, 'BookingPage');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
	const { revision = 0 } = (await visitIn(demo)) ?? {};
	await changeVisit(demo, EVENING, revision);
	const saves = await holdBack(page, 'ChangeBooking');
	await expect(visitOf).toBeFocused();
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await press(page, 'Control+z');
	await expect(visitOf).toHaveAccessibleName(/12:15 – 2:45pm$/);
	saves.release();
	await expect(note(page).getByRole('alert')).toHaveText(/changed the time to .* 6:00\sPM/);
	weeks.release();
	await expect(visitOf).toHaveAccessibleName(/6 – 7pm$/);
	expect(await visitIn(demo)).toMatchObject(EVENING);
});

const nudge = async (page: Page, target: Locator) => {
	await target.focus();
	await press(page, 'Space', 'ArrowDown', 'Enter');
};

test('Undo takes back a move on its way, and what somebody else set before it stays', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	const weeks = await holdBack(page, 'BookingPage');
	await nudge(page, visitOf);
	await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
	const { revision = 0 } = (await visitIn(demo)) ?? {};
	await changeVisit(demo, EVENING, revision);
	weeks.release();
	await expect(visitOf).toHaveAccessibleName(/6 – 7pm$/);
	const saves = await holdBack(page, 'ChangeBooking');
	await nudge(page, visitOf);
	await expect(visitOf).toHaveAccessibleName(/6:15 – 7:15pm$/);
	await press(page, 'Control+z');
	await expect(visitOf).toHaveAccessibleName(/6 – 7pm$/);
	saves.release();
	await expect(page.getByText('Moved back to Mon, 6 – 7pm')).toBeVisible();
	expect(await visitIn(demo)).toMatchObject(EVENING);
});

test('Undo takes back the move on its way, and the one before it of another booking stays', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const lunch = block(page, /^Team lunch, .+, Kiln Hall/);
	await nudge(page, visitOf);
	await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
	const saves = await holdBack(page, 'ChangeBooking');
	await nudge(page, lunch);
	await expect(lunch).toHaveAccessibleName(/11:15am – 12:15pm$/);
	await press(page, 'Control+z');
	await expect(lunch).toHaveAccessibleName(/11am – 12pm$/);
	saves.release();
	await expect(page.getByText('Moved back to Mon, 11am – 12pm')).toBeVisible();
	await expect(visitOf).toHaveAccessibleName(/12:15 – 2:45pm$/);
	expect(await startOf(demo, 'Team lunch')).toBe(hourOn(0, 11));
	expect(await startOf(demo, 'Client visit')).toBe(hourOn(0, 12.25));
});

for (const when of ['while the earlier one is on its way', 'when the earlier one is saved last'])
	test(`Undo takes back the later of two moves ${when}`, async ({ page, start: serve }) => {
		const demo = await serve(drawnWeek);
		await start(page, demo);
		const visitOf = block(page, /^Client visit, .+, Loft/);
		const lunch = block(page, /^Team lunch, .+, Kiln Hall/);
		const visit = `"bookingId":"${planned('Client visit').id}"`;
		const { held, release } = await holdBack(page, 'ChangeBooking', visit);
		await nudge(page, visitOf);
		await expect.poll(() => held.length).toBe(1);
		await nudge(page, lunch);
		await expect(page.getByText('Moved to Mon, 11:15am – 12:15pm')).toBeVisible();
		if (when.startsWith('when')) {
			const isVisit = (request: Request) => Boolean(request.postData()?.includes(visit));
			const saved = Promise.race([
				page.waitForEvent('requestfinished', isVisit),
				page.waitForEvent('requestfailed', isVisit)
			]);
			release();
			await saved;
		}
		await press(page, 'Control+z');
		await expect(lunch).toHaveAccessibleName(/11am – 12pm$/);
		await expect.poll(() => startOf(demo, 'Team lunch')).toBe(hourOn(0, 11));
		release();
		await expect.poll(() => startOf(demo, 'Client visit')).toBe(hourOn(0, 12.25));
	});

test('Undo right after the first move takes it back, and a second one does nothing', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const saves = await holdBack(page, 'ChangeBooking');
	await nudge(page, visitOf);
	await expect(visitOf).toHaveAccessibleName(/12:15 – 2:45pm$/);
	await press(page, 'Control+z');
	await expect(visitOf).toHaveAccessibleName(/12 – 2:30pm$/);
	await press(page, 'Control+z');
	saves.release();
	await expect(page.getByText('Moved back to Mon, 12 – 2:30pm')).toBeVisible();
	await expect(visitOf).toHaveAccessibleName(/12 – 2:30pm$/);
	expect(await startOf(demo, 'Client visit')).toBe(hourOn(0, 12));
});

test('Undo of the third of three quick moves leaves the second', async ({ page, start: serve }) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const saves = await holdBack(page, 'ChangeBooking');
	for (const place of [/12:15 – 2:45pm$/, /12:30 – 3pm$/, /12:45 – 3:15pm$/]) {
		await nudge(page, visitOf);
		await expect(visitOf).toHaveAccessibleName(place);
	}
	await press(page, 'Control+z');
	await expect(visitOf).toHaveAccessibleName(/12:30 – 3pm$/);
	saves.release();
	await expect.poll(() => startOf(demo, 'Client visit')).toBe(hourOn(0, 12.5));
});

test('Undo of a move that waited behind a refused one leads to the last saved place', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const planning = block(page, /^Week planning, .+, Harbor Room/);
	const saves = await holdBack(page, 'ChangeBooking');
	await planning.focus();
	const occupied = Array.from({ length: 14 }, () => 'ArrowDown');
	await press(page, 'Space', ...occupied, 'Enter');
	await expect(planning).toHaveAccessibleName(/1 – 2:30pm$/);
	await planning.focus();
	await press(page, 'Space', 'ArrowUp', 'ArrowUp', 'Enter');
	saves.release();
	await expect(page.getByText('Moved to Mon, 12:30 – 2pm')).toBeVisible();
	await press(page, 'Control+z');
	await expect(planning).toHaveAccessibleName(/9:30 – 11am$/);
	await expect.poll(() => startOf(demo, 'Week planning')).toBe(hourOn(0, 9.5));
	await expect(note(page)).toHaveCount(0);
});

for (const way of ['pointer', 'keyboard'] as const)
	test(`a block held with the ${way} while the week is read again leaves the change of somebody else`, async ({
		page,
		start: serve
	}) => {
		const demo = await serve(drawnWeek);
		await start(page, demo);
		const visitOf = block(page, /^Client visit, .+, Loft/);
		const drag = way === 'pointer' ? await grab(page, visitOf) : undefined;
		if (drag) await drag.by(0, HOUR);
		else {
			await visitOf.focus();
			await press(page, 'Space', 'ArrowDown');
		}
		await expect(ghost(page)).toBeVisible();
		await changeVisit(demo, EVENING);
		await returnToTab(page);
		await expect(visitOf).toHaveAccessibleName(/6 – 7pm$/);
		if (drag) await drag.drop();
		else await press(page, 'Enter');
		await expect(note(page).getByRole('alert')).toHaveText(/changed the time to .* 6:00\sPM/);
		await expect(visitOf).toHaveAccessibleName(/6 – 7pm$/);
		expect(await visitIn(demo)).toMatchObject(EVENING);
	});

test('a block dragged to another room leaves the room that somebody else chose meanwhile', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo, '?view=day&day=2026-12-28');
	const [from, to] = await Promise.all([boxOf(room(page, 'Loft')), boxOf(room(page, 'Studio'))]);
	const drag = await grab(page, block(page, /^Client visit, /));
	await drag.by(to.x - from.x, 0);
	await changeVisit(demo, { roomId: '4' });
	await returnToTab(page);
	await expect(block(page, /^Client visit, .+, Workshop/)).toBeVisible();
	await drag.drop();
	await expect(note(page).getByRole('alert')).toHaveText(/changed the room to Workshop/);
	expect(await visitIn(demo)).toMatchObject({ roomId: '4', start: hourOn(0, 12) });
});

test('a drag in time is refused when somebody else chose another room meanwhile', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const drag = await grab(page, block(page, /^Client visit, .+, Loft/));
	await drag.by(0, HOUR * 4);
	await changeVisit(demo, { roomId: '4' });
	await returnToTab(page);
	const visitOf = block(page, /^Client visit, .+, Workshop/);
	await expect(visitOf).toBeVisible();
	await drag.drop();
	await expect(note(page).getByRole('alert')).toHaveText(/changed the room to Workshop/);
	await expect(visitOf).toHaveAccessibleName(/12 – 2:30pm$/);
	expect(await visitIn(demo)).toMatchObject({ roomId: '4', start: hourOn(0, 12) });
});

test('a drag in time keeps the reason that somebody else wrote meanwhile', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const drag = await grab(page, block(page, /^Client visit, .+, Loft/));
	await drag.by(0, HOUR * 4);
	await changeVisit(demo, { reason: 'Client tour' });
	await returnToTab(page);
	const visitOf = block(page, /^Client tour, .+, Loft/);
	await expect(visitOf).toBeVisible();
	await drag.drop();
	await expect(visitOf).toHaveAccessibleName(/4 – 6:30pm$/);
	await expect(page.getByText('Moved to Mon, 4 – 6:30pm')).toBeVisible();
	expect(await visitIn(demo)).toMatchObject({ reason: 'Client tour', start: hourOn(0, 16) });
});

test('a drag goes through when the week is read again without a change', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	const drag = await grab(page, visitOf);
	await drag.by(0, HOUR * 4);
	await readAgain(page);
	await drag.drop();
	await expect(page.getByText('Moved to Mon, 4 – 6:30pm')).toBeVisible();
	expect(await visitIn(demo)).toMatchObject({ start: hourOn(0, 16) });
});

test('a block lifted before the move before it is saved goes on from there', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	const saves = await holdBack(page, 'ChangeBooking');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await expect(visitOf).toBeFocused();
	await press(page, 'Space', 'ArrowDown');
	saves.release();
	await expect(page.getByText('Moved to Mon, 12:15 – 2:45pm')).toBeVisible();
	await press(page, 'Enter');
	await expect(page.getByText('Moved to Mon, 12:30 – 3pm')).toBeVisible();
	expect(await visitIn(demo)).toMatchObject({ start: hourOn(0, 12.5), end: hourOn(0, 15) });
});

test('a block lifted over a move that is refused then leaves the change of somebody else', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	const saves = await holdBack(page, 'ChangeBooking');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await changeVisit(demo, EVENING);
	await readAgain(page);
	await expect(visitOf).toHaveAccessibleName(/12:15 – 2:45pm$/);
	await expect(visitOf).toBeFocused();
	await press(page, 'Space', 'ArrowDown');
	saves.release();
	await expect(visitOf).toHaveAccessibleName(/6 – 7pm$/);
	await expect(ghost(page)).toBeVisible();
	await press(page, 'Enter');
	await expect(ghost(page)).toHaveCount(0);
	await expect.poll(() => saves.held.length).toBe(2);
	await expect(note(page).getByRole('alert')).toHaveText(/changed the time to .* 6:00\sPM/);
	expect(await visitIn(demo)).toMatchObject(EVENING);
});

test('a move back to the old place before the answer is saved after it', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	const saves = await holdBack(page, 'ChangeBooking');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await expect(visitOf).toHaveAccessibleName(/12:15 – 2:45pm$/);
	await expect(visitOf).toBeFocused();
	await press(page, 'Space', 'ArrowUp', 'Enter');
	await expect(visitOf).toHaveAccessibleName(/12 – 2:30pm$/);
	saves.release();
	await expect(page.getByText('Moved to Mon, 12 – 2:30pm')).toBeVisible();
	expect(await visitIn(demo)).toMatchObject({ start: hourOn(0, 12), revision: 4 });
});

const DAY = '?view=day&day=2026-12-28';
const dropIn = async (page: Page, name: string) => {
	const [loft, to] = await Promise.all([boxOf(room(page, 'Loft')), boxOf(room(page, name))]);
	const drag = await grab(page, block(page, /^Client visit, .+, Loft/));
	await drag.by(to.x - loft.x, 0);
	await drag.drop();
	await expect(block(page, new RegExp(`^Client visit, .+, ${name}`))).toBeFocused();
};

test('a move that waits keeps its room when a new time follows', async ({ page, start: serve }) => {
	const demo = await serve(drawnWeek);
	await start(page, demo, DAY);
	await block(page, /^Client visit, /).focus();
	const saves = await holdBack(page, 'ChangeBooking');
	await press(page, 'Space', 'ArrowUp', 'Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await dropIn(page, 'Studio');
	await press(page, 'Space', 'ArrowUp', 'Enter');
	saves.release();
	await expect(page.getByText(/^Moved to Mon, 11:30am – 2pm/)).toBeVisible();
	const studio = drawnRooms.find(({ name }) => name === 'Studio')?.id;
	expect(await visitIn(demo)).toMatchObject({ roomId: studio, start: hourOn(0, 11.5) });
});

test('a room that is occupied is told, also when a new time waits behind it', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo, DAY);
	const saves = await holdBack(page, 'ChangeBooking');
	await dropIn(page, 'Harbor Room');
	await expect.poll(() => saves.held.length).toBe(1);
	await press(page, 'Space', 'ArrowDown', 'Enter');
	saves.release();
	await expect(note(page).getByRole('alert')).toHaveText(/occupied/);
	await expect(block(page, /^Client visit, .+, Loft, .* 12 – 2:30pm$/)).toHaveCount(1);
	expect(await visitIn(demo)).toMatchObject({ start: hourOn(0, 12), revision: 2 });
});

test('a move behind one whose answer got lost goes through', async ({ page, start: serve }) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	const gate = Promise.withResolvers<void>();
	const commands: string[] = [];
	await page.route('**/api/', async (route) => {
		const asked = route.request().postData() ?? '';
		if (!asked.includes('"tag":"ChangeBooking"')) return route.fallback();
		commands.push(/"commandId":"([^"]+)"/.exec(asked)?.[1] ?? '');
		if (commands.length > 4 || commands.at(-1) !== commands[0]) return route.fallback();
		await gate.promise;
		await route.fetch();
		return route.abort();
	});
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect.poll(() => commands.length).toBe(1);
	await expect(visitOf).toHaveAccessibleName(/12:15 – 2:45pm$/);
	await expect(visitOf).toBeFocused();
	await press(page, 'Space', 'ArrowDown', 'Enter');
	gate.resolve();
	await expect(page.getByText('Moved to Mon, 12:30 – 3pm')).toBeVisible({ timeout: 15_000 });
	await expect(note(page)).toHaveCount(0);
	expect(await visitIn(demo)).toMatchObject({ start: hourOn(0, 12.5) });
	expect(new Set(commands).size).toBe(2);
});

test('a refused move counts as no unsaved value on another page', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	await block(page, /^Client visit, .+, Loft/).focus();
	await changeVisit(demo, EVENING);
	const saves = await holdBack(page, 'ChangeBooking');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect.poll(() => saves.held.length).toBe(1);
	await page.getByRole('link', { name: 'Rooms', exact: true }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
	await expect(page.locator('[data-cell]').first()).toBeVisible();
	saves.release();
	await expect(page.getByText('Client visit was not moved')).toBeVisible();
	await expect(page.getByText(/not saved/)).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Go to next', exact: true })).toHaveCount(0);
});

test('a lost connection puts the block back, and the next try moves it', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await expect(visitOf).toBeVisible();
	await page.route('**/api/', (route) =>
		route.request().postData()?.includes('"tag":"ChangeBooking"') ? route.abort() : route.continue()
	);
	const drag = await grab(page, visitOf);
	await drag.by(0, HOUR * 4);
	await drag.drop();
	await expect(note(page).getByRole('alert')).toHaveText(/^No answer from the server/);
	await expect(visitOf).toHaveAccessibleName(/12 – 2:30pm$/);
	await page.unroute('**/api/');
	await note(page).getByRole('button', { name: 'Try again' }).click();
	await expect(visitOf).toHaveAccessibleName(/4 – 6:30pm$/);
	await expect(note(page)).toHaveCount(0);
	await expect.poll(() => startOf(demo, 'Client visit')).toBe(hourOn(0, 16));
});

test('a next try that comes after a change of somebody else is refused for good', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await visitOf.focus();
	await page.route('**/api/', (route) =>
		route.request().postData()?.includes('"tag":"ChangeBooking"') ? route.abort() : route.continue()
	);
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect(note(page).getByRole('alert')).toHaveText(/^No answer from the server/);
	await page.unroute('**/api/');
	await changeVisit(demo, EVENING);
	await note(page).getByRole('button', { name: 'Try again' }).click();
	await expect(note(page).getByRole('alert')).toHaveText(/changed the time to .* 6:00\sPM/);
	await expect(note(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
	expect(await visitIn(demo)).toMatchObject(EVENING);
});

test('a move whose answer got lost shows as soon as the week is read again', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft/);
	await expect(visitOf).toBeVisible();
	await page.route('**/api/', async (route) => {
		if (!route.request().postData()?.includes('"tag":"ChangeBooking"')) return route.continue();
		await route.fetch();
		await route.abort();
	});
	const lost = page.waitForEvent('requestfailed');
	const drag = await grab(page, visitOf);
	await drag.by(0, HOUR * 4);
	await drag.drop();
	await lost;
	await page.waitForResponse((answer) =>
		Boolean(answer.request().postData()?.includes('"tag":"BookingPage"'))
	);
	await expect.poll(() => startOf(demo, 'Client visit')).toBe(hourOn(0, 16));
	await expect(visitOf).toHaveAccessibleName(/4 – 6:30pm$/);
	await expect(note(page)).toHaveCount(0);
});

test('a person whose right ends with the calendar open moves nothing, and hears why', async ({
	page,
	start: serve
}) => {
	const { id } = planned('Client visit');
	const demo = await serve({
		...drawnWeek,
		bookings: drawnWeek.bookings.map((booking) =>
			booking.id === id ? { ...booking, personId: '2' } : booking
		)
	});
	await start(page, demo);
	const visitOf = block(page, /^Client visit, .+, Loft, Monday/);
	await expect(visitOf).toBeVisible();
	await Effect.runPromise(demo.makeMember('1'));
	const drag = await grab(page, visitOf);
	await drag.by(0, HOUR * 4);
	await drag.drop();
	await expect(visitOf).toHaveCount(0);
	await expect(page.getByText('Client visit was not moved')).toBeVisible();
	await expect(note(page)).toHaveCount(0);
	const kept = await Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(demo.clientOf('2'), (owner) => owner.BookingRecord({ bookingId: id }))
		)
	);
	expect(kept?.start).toBe(hourOn(0, 12));
});

test('a member moves their own booking in time, and it stays in its room', async ({
	page,
	start: serve
}) => {
	const member = drawnWeek.persons.find(({ role }) => role === 'member');
	if (!member) throw new Error('no member');
	const own = ['Client visit', 'Podcast'].map((reason) => planned(reason).id);
	const demo = await serve({
		...drawnWeek,
		bookings: drawnWeek.bookings.map((booking) =>
			own.includes(booking.id) ? { ...booking, personId: member.id } : booking
		)
	});
	await start(page, demo, '?view=day&day=2026-12-28', member.id);
	const [from, to] = await Promise.all([boxOf(room(page, 'Loft')), boxOf(room(page, 'Studio'))]);
	const drag = await grab(page, block(page, /^Client visit, /));
	await drag.by(to.x - from.x, HOUR);
	await drag.drop();
	await expect(
		block(page, /^Client visit, .+, Loft, Monday, December 28, 1 – 3:30pm$/)
	).toBeFocused();
	await expect.poll(() => startOf(demo, 'Client visit')).toBe(hourOn(0, 13));
});

test('a move over the change of the clock keeps the length', async ({ page, start: serve }) => {
	const booked = bookedSet(
		[
			{
				id: '1',
				start: Date.UTC(2026, 2, 28, 0),
				end: Date.UTC(2026, 2, 28, 3),
				roomId: '3',
				reason: 'Night shift'
			}
		],
		drawnRooms
	);
	await start(page, await serve(booked), '?view=week&day=2026-03-28');
	await block(page, /^Night shift/).focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowRight');
	await expect(ghost(page)).toHaveText('Night shift1 – 5am');
	await page.keyboard.press('Enter');
	await expect(block(page, /^Night shift, .+, Loft, Sunday, March 29, 1 – 5am$/)).toBeFocused();
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	const middleOf = async (page: Page) => {
		const visitOf = block(page, /^Client visit, /);
		await visitOf.scrollIntoViewIfNeeded();
		const { x, y, width, height } = await boxOf(visitOf);
		return { x: x + width / 2, y: y + height / 2, bottom: y + height };
	};

	test('a finger that rests on a booking lifts it, and the page stays under it', async ({
		page,
		start: serve,
		browserName
	}) => {
		await start(page, await serve(drawnWeek), '?view=day&day=2026-12-28');
		const { x, y } = await middleOf(page);
		const finger = await fingerOn(page, browserName, x, y);
		await expect(ghost(page)).toHaveText('Client visit12 – 2:30pm');
		const before = await region(page).evaluate((node) => node.scrollTop);
		for (const down of [10, 30, 50]) await finger.move(y + down);
		await expect(ghost(page)).toHaveText('Client visit1 – 3:30pm');
		expect(await region(page).evaluate((node) => node.scrollTop)).toBe(before);
		await finger.end();
		await expect(
			block(page, /^Client visit, .+, Loft, Monday, December 28, 1 – 3:30pm$/)
		).toBeVisible();
		await expect(page.getByText('Moved to Mon, 1 – 3:30pm')).toBeVisible();
		await expect(page.getByRole('dialog', { name: 'Client visit' })).toHaveCount(0);
	});

	test('a finger that moves at once scrolls the hours and moves nothing', async ({
		page,
		start: serve,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'only Chromium takes a finger that scrolls');
		await start(page, await serve(drawnWeek), '?view=day&day=2026-12-28');
		const { x, y } = await middleOf(page);
		const before = await region(page).evaluate((node) => node.scrollTop);
		const finger = await fingerOn(page, browserName, x, y);
		for (const up of [15, 40, 80, 120, 160]) await finger.move(y - up);
		await finger.end();
		await expect
			.poll(() => region(page).evaluate((node) => node.scrollTop))
			.toBeGreaterThan(before + 80);
		await expect(ghost(page)).toHaveCount(0);
		await expect(block(page, /^Client visit, .+, Loft, .* 12 – 2:30pm$/)).toHaveCount(1);
	});

	test('a finger on the lower edge changes the end', async ({
		page,
		start: serve,
		browserName
	}) => {
		await start(page, await serve(drawnWeek), '?view=day&day=2026-12-28');
		const { x, bottom } = await middleOf(page);
		const finger = await fingerOn(page, browserName, x, bottom - 8);
		await expect(ghost(page)).toBeVisible();
		for (const down of [10, 25]) await finger.move(bottom - 8 + down);
		await expect(ghost(page)).toHaveText('Client visit12 – 3pm');
		await finger.end();
		await expect(
			block(page, /^Client visit, .+, Loft, Monday, December 28, 12 – 3pm$/)
		).toBeVisible();
	});
});

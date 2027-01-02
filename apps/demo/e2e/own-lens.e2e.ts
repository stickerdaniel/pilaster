import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { drawn, holdBack, open, returnToTab, set, standsStill, test, type Demo } from './demo.ts';

const HOUR = 3_600_000;
const ROUND = 16_000;
const [booking] = set.bookings as [(typeof set.bookings)[number]];
const [office] = set.rooms.filter(({ status, icom }) => status === 'open' && !icom) as [
	(typeof set.rooms)[number]
];
const rooms = Array.from({ length: 60 }, (_, index) => ({
	...office,
	id: `room-${index}`,
	name: `Room ${index}`,
	icom: index === 23
}));
const requests = {
	...set,
	rooms: [...set.rooms, ...rooms],
	bookings: rooms.map(({ id: roomId }, index) => ({
		...booking,
		id: `r${String(index).padStart(3, '0')}`,
		roomId,
		status: 'requested' as const,
		revision: 1,
		start: booking.start + index * HOUR,
		end: booking.start + index * HOUR + HOUR / 2
	}))
};

const twice = {
	...requests,
	bookings: requests.bookings.slice(0, 4).map((each, index) => ({
		...each,
		roomId: `room-${[0, 1, 0, 2][index]}`
	}))
};

const names = (page: Page) => page.locator('tbody td a[href^="/rooms/"]');
const menuOf = (page: Page, name: string) =>
	page.getByRole('button', { name: `Actions for ${name}`, exact: true });
const across = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const placesOf = (page: Page) =>
	page.getByRole('menuitem').evaluateAll((items) =>
		items.map((item) => {
			const { x, y, width, height } = item.getBoundingClientRect();
			return [
				item.textContent.replace(' (opens in a new tab)', ''),
				...[x, y, width, height].map(Math.round)
			];
		})
	);

test.use({ contextOptions: { reducedMotion: 'reduce' } });

test('the menu button of a row is closed until its menu is there', async ({ page, start }) => {
	const { promise: loaded, resolve: load } = Promise.withResolvers<void>();
	await page.route('**/assets/record-menu-*.js', async (route) => {
		await loaded;
		await route.continue();
	});
	await open(page, await start(requests), { path: '/requests' });
	await expect(menuOf(page, 'Room 0')).toBeDisabled();
	load();
	await menuOf(page, 'Room 0').click();
	await expect(page.getByRole('menuitem', { name: 'Close room' })).toBeVisible();
});

test('a menu that does not load says so', async ({ page, start }) => {
	await page.route('**/assets/record-menu-*.js', (route) => route.abort());
	await open(page, await start(requests), { path: '/requests' });
	await menuOf(page, 'Room 0').click();
	await expect(page.getByRole('menuitem')).toHaveText([
		'The actions did not arrive. Reload the page to try again.'
	]);
	await page.keyboard.press('Escape');
	await names(page).first().click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Room 0');
});

test('a range with Shift follows the rows, and the rows of one room stay ticked together', async ({
	page,
	start
}) => {
	await open(page, await start(twice), { path: '/requests' });
	const boxes = page.locator('tbody').getByRole('checkbox');
	const ticks = () =>
		boxes.evaluateAll((all) => all.map((box) => box.getAttribute('aria-checked') === 'true'));
	await expect(boxes).toHaveCount(4);
	await boxes.nth(3).click();
	await boxes.nth(2).click({ modifiers: ['Shift'] });
	await expect(page.getByText('3 of 4 requests selected')).toBeVisible();
	expect(await ticks()).toEqual([true, false, true, true]);
	await page.getByRole('checkbox', { name: 'Select all rows' }).click();
	expect(await ticks()).toEqual([false, false, false, false]);
	await boxes.nth(1).click();
	await boxes.nth(3).click({ modifiers: ['Shift'] });
	await expect(page.getByText('4 of 4 requests selected')).toBeVisible();
	expect(await ticks()).toEqual([true, true, true, true]);
});

const moveToRoom3 = (demo: Demo) =>
	Effect.runPromise(
		demo.client.ChangeBooking({
			bookingId: 'r001',
			roomId: 'room-1',
			revision: 1,
			changes: { roomId: 'room-3' }
		})
	);
const readsAgain = async (page: Page, demo: Demo, ask: (page: Page) => Promise<unknown>) => {
	const answers = () =>
		demo.traffic.filter(({ asked, answered }) => asked.includes('"tag":"RequestPage"') && answered)
			.length;
	const before = answers();
	await ask(page);
	await expect.poll(answers).toBeGreaterThan(before);
	await page.evaluate(() => new Promise(requestAnimationFrame));
};
const round = (page: Page) => page.clock.runFor(ROUND);
const closeIn = (page: Page) => page.getByRole('menuitem', { name: 'Close room', exact: true });
const pressEnterAt = async (button: Locator) => {
	await expect(button).toBeEnabled();
	await button.press('Enter');
};
const openByKey = async (page: Page, name: string) => {
	await pressEnterAt(menuOf(page, name));
	await expect(closeIn(page)).not.toHaveAttribute('aria-disabled', 'true');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[role=menuitem]:focus')).toHaveCount(1);
};

test('a row names its new room in the round after its menu closes, and the focus stays at its button', async ({
	page,
	start
}) => {
	const demo = await start(twice);
	await page.clock.install();
	await open(page, demo, { path: '/requests' });
	await openByKey(page, 'Room 1');
	await moveToRoom3(demo);
	await readsAgain(page, demo, round);
	await expect(menuOf(page, 'Room 1')).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Escape');
	await expect(menuOf(page, 'Room 1')).toBeFocused();
	await readsAgain(page, demo, round);
	await expect(menuOf(page, 'Room 3')).toBeFocused();
	await page.keyboard.press('Enter');
	await closeIn(page).click();
	await expect(page.getByRole('dialog', { name: 'Close Room 3' })).toBeVisible();
});

test('a menu closes the room that the person read, also when its request moved meanwhile', async ({
	page,
	start
}) => {
	const demo = await start(twice);
	const closed: string[] = [];
	page.on('request', (request) => {
		const body = request.postData() ?? '';
		if (body.includes('"tag":"CloseRoom"')) closed.push(body);
	});
	await open(page, demo, { path: '/requests' });
	await openByKey(page, 'Room 1');
	await moveToRoom3(demo);
	await readsAgain(page, demo, returnToTab);
	await closeIn(page).click();
	const dialog = page.getByRole('dialog', { name: 'Close Room 1' });
	await dialog.getByRole('button', { name: 'Close room' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(menuOf(page, 'Room 3')).toBeVisible();
	expect(closed).toEqual([expect.stringContaining('"room-1"')]);
});

test('an open menu closes when the rows after a change of the person name another room, and the focus stays', async ({
	page,
	start
}) => {
	const demo = await start(twice);
	await open(page, demo, { path: '/requests' });
	await menuOf(page, 'Room 2').click();
	await closeIn(page).click();
	const dialog = page.getByRole('dialog', { name: 'Close Room 2' });
	const { held, release } = await holdBack(page, 'RequestPage');
	await dialog.getByRole('button', { name: 'Close room' }).click();
	await expect(dialog).toHaveCount(0);
	await expect.poll(() => held.length).toBeGreaterThan(0);
	await openByKey(page, 'Room 1');
	await moveToRoom3(demo);
	release();
	const button = menuOf(page, 'Room 3');
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByRole('menuitem')).toHaveCount(0);
	await expect(button).toBeFocused();
});

test('a press ahead of the code of the menus opens nothing once its row names another room', async ({
	page,
	start
}) => {
	const demo = await start(twice);
	const { promise: loaded, resolve: load } = Promise.withResolvers<void>();
	await page.route('**/assets/menus-*.js', async (route) => {
		await loaded;
		await route.continue();
	});
	await open(page, demo, { path: '/requests' });
	const [before, button] = [menuOf(page, 'Room 1'), menuOf(page, 'Room 3')];
	await pressEnterAt(before);
	await expect(before).toHaveAttribute('aria-expanded', 'true');
	await Effect.runPromise(
		demo.client.ChangeBooking({
			bookingId: 'r001',
			roomId: 'room-1',
			revision: 1,
			changes: { roomId: 'room-3' }
		})
	);
	await returnToTab(page);
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	load();
	await expect(button).toHaveAttribute('data-slot', 'button');
	await expect(page.getByRole('menuitem')).toHaveCount(0);
	await expect(button).toBeFocused();
	await pressEnterAt(button);
	await expect(page.getByRole('menuitem', { name: 'Close room' })).toBeVisible();
});

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
]) {
	test(`the box in the head takes the requests of all pages, and a row opens its room at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(viewport);
		await open(page, await start(requests), { path: '/requests' });
		await expect(names(page)).toHaveCount(25);
		expect(await across(page)).toBe(0);
		await page.getByRole('checkbox', { name: 'Select all rows' }).click();
		const count = requests.bookings.length;
		await expect(page.getByText(`${count} of ${count} requests selected`)).toBeVisible();
		expect(await across(page)).toBe(0);
		await names(page).first().click();
		await expect(page).toHaveURL(/\/rooms\/room-0$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Room 0');
	});

	for (const [which, name, height] of [
		['first row', 'Room 0', viewport.height],
		['last row', 'Room 24', 480],
		['row of a blocked room', 'Room 23', 480]
	] as const)
		test(`the menu of the ${which} keeps its place when its room arrives at ${viewport.width} px`, async ({
			page,
			start
		}) => {
			await page.setViewportSize({ ...viewport, height });
			const held = ['RoomDetails'];
			const { answer } = await open(page, await start(requests), { path: '/requests', held });
			await expect(names(page)).toHaveCount(25);
			await menuOf(page, name).click();
			const items = page.getByRole('menuitem');
			const [close, edit] = ['Close room', 'Edit'].map((name) =>
				page.getByRole('menuitem', { name, exact: true })
			) as [Locator, Locator];
			await expect(close).toBeInViewport({ ratio: 1 });
			await expect(edit).toHaveAttribute('aria-disabled', 'true');
			await standsStill(page);
			const waiting = await placesOf(page);
			answer();
			await expect(edit).not.toHaveAttribute('aria-disabled', 'true');
			await drawn(page);
			const reason = 'The intercom rings in this room.';
			const arrived = await placesOf(page);
			expect(arrived.filter(([text]) => !`${text}`.startsWith(reason))).toEqual(waiting);
			await expect(items.last()).toBeInViewport();
			await page.keyboard.press('End');
			await expect(items.last()).toBeInViewport({ ratio: 1 });
			if (name === 'Room 23') {
				await expect(items.filter({ hasText: reason })).toBeInViewport({ ratio: 1 });
				await expect(close).toHaveAttribute('aria-disabled', 'true');
				return;
			}
			await close.click();
			await expect(page.getByRole('dialog')).toContainText(name);
		});
}

const blockedInTheMiddle = {
	...requests,
	rooms: requests.rooms.map((room) => (room.id === 'room-12' ? { ...room, icom: true } : room))
};
const moveTo = (button: Locator, top: number) =>
	button.evaluate((node, top) => {
		for (let box = node.parentElement; box; box = box.parentElement)
			box.scrollTop += node.getBoundingClientRect().top - top;
	}, top);

for (const width of [1440, 390])
	for (const [side, top, height] of [
		['below', 330, 540],
		['above', 180, 330]
	] as const)
		test(`a menu that opened ${side} its button keeps its items in place when a long reason arrives at ${width} px`, async ({
			page,
			start
		}) => {
			await page.setViewportSize({ width, height });
			const held = ['RoomDetails'];
			const { answer } = await open(page, await start(blockedInTheMiddle), {
				path: '/requests',
				held
			});
			await expect(names(page)).toHaveCount(25);
			const button = menuOf(page, 'Room 12');
			await expect(async () => {
				await moveTo(button, top);
				expect(Math.abs(((await button.boundingBox())?.y ?? 0) - top)).toBeLessThan(8);
			}).toPass();
			await button.click();
			const items = page.getByRole('menuitem');
			await expect(items).toHaveCount(4);
			await standsStill(page);
			const waiting = await placesOf(page);
			const at = (await button.boundingBox())?.y ?? 0;
			expect(Number(waiting[0]?.[2]) > at).toBe(side === 'below');
			answer();
			const reason = items.filter({ hasText: 'The intercom rings in this room.' });
			await expect(reason).toHaveCount(1);
			await drawn(page);
			expect((await placesOf(page)).slice(0, 4)).toEqual(waiting);
			await page.keyboard.press('End');
			await expect(reason).toBeFocused();
			await expect(reason).toBeInViewport({ ratio: 1 });
			await page.setViewportSize({ width, height: side === 'below' ? 440 : 700 });
			await expect(items.first()).toBeInViewport({ ratio: 1 });
			await expect(reason).toBeInViewport({ ratio: 1 });
		});

for (const width of [1440, 390])
	test(`a menu opens below its button when it just fits there at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 480 });
		const held = ['RoomDetails'];
		await open(page, await start(requests), { path: '/requests', held });
		await expect(names(page)).toHaveCount(25);
		const button = menuOf(page, 'Room 12');
		const topOf = async (part: Locator) => (await part.boundingBox())?.y ?? 0;
		await expect(async () => {
			await button.evaluate((node) => node.scrollIntoView({ inline: 'end' }));
			await moveTo(button, 300);
			expect(Math.abs((await topOf(button)) - 300)).toBeLessThan(2);
			await expect(button).toBeInViewport({ ratio: 1, timeout: 100 });
		}).toPass();
		await button.click();
		await expect(page.getByRole('menuitem')).toHaveCount(4);
		await drawn(page);
		await drawn(page);
		const [first] = await placesOf(page);
		expect(Math.abs((await topOf(button)) - 300)).toBeLessThan(2);
		expect(first?.[2]).toBeGreaterThan(300);
	});

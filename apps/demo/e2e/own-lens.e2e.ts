import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, returnToTab, set, test } from './demo.ts';

const HOUR = 3_600_000;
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

test('an open menu closes when its row names another room, and the focus stays at its button', async ({
	page,
	start
}) => {
	const demo = await start(twice);
	const closed: unknown[] = [];
	page.on('request', (request) => {
		if (/"tag":"CloseRoom/.test(request.postData() ?? '')) closed.push(request.postData());
	});
	await open(page, demo, { path: '/requests' });
	const close = page.getByRole('menuitem', { name: 'Close room', exact: true });
	await expect(menuOf(page, 'Room 1')).toHaveAttribute('aria-expanded', 'false');
	await menuOf(page, 'Room 1').focus();
	await page.keyboard.press('Enter');
	await expect(close).not.toHaveAttribute('aria-disabled', 'true');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[role=menuitem]:focus')).toHaveCount(1);
	await Effect.runPromise(
		demo.client.ChangeBooking({
			bookingId: 'r001',
			roomId: 'room-1',
			revision: 1,
			changes: { roomId: 'room-3' }
		})
	);
	await returnToTab(page);
	const button = menuOf(page, 'Room 3');
	await expect(button).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByRole('menuitem')).toHaveCount(0);
	await expect(button).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(close).not.toHaveAttribute('aria-disabled', 'true');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	expect(closed).toEqual([]);
	await close.click();
	await expect(page.getByRole('dialog', { name: 'Close Room 3' })).toBeVisible();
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
	await before.press('Enter');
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
	await button.press('Enter');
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
			const waiting = await placesOf(page);
			answer();
			await expect(edit).not.toHaveAttribute('aria-disabled', 'true');
			const reason = 'The intercom rings in this room.';
			const arrived = await placesOf(page);
			expect(arrived.filter(([text]) => !`${text}`.startsWith(reason))).toEqual(waiting);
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

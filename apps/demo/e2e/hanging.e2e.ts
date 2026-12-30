import { expect, type Page } from '@playwright/test';
import { open, set, standsStill, tabTo, test } from './demo.ts';

const [unused, used] = set.locations as [
	(typeof set.locations)[number],
	(typeof set.locations)[number]
];
const HERE = 5;
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	rooms: set.rooms.map((room, index) => ({
		...room,
		locationId: index < HERE ? used.id : null,
		status: index === 0 ? ('closed' as const) : room.status
	}))
};
const LINE = `${HERE} rooms name this location, ${HERE - 1} of them open`;
const PAGE = `/locations/${used.id}`;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const question = (page: Page, { name } = used) =>
	page.getByRole('dialog', { name: `Archive ${name}` });
const box = (page: Page) => question(page).locator('[data-slot=hanging]');
const line = (page: Page) => box(page).getByRole('link');
const standing = (page: Page) =>
	page.locator('[role=dialog]:not([data-starting-style]) [data-slot=hanging]');
const stopClock = async (page: Page) => {
	await page.clock.install();
	await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
};
const placeOf = (page: Page) =>
	question(page).evaluate((shown) => {
		const { x, y, width, height } = shown.getBoundingClientRect();
		return [x, y, width, height].map(Math.round);
	});

for (const [width, colorScheme] of [
	[1440, 'light'],
	[390, 'dark']
] as const) {
	test(`the keyboard reads what names a location and archives it at ${width} px`, async ({
		page,
		start
	}) => {
		await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
		await page.setViewportSize({ width, height: 900 });
		const { settled } = await open(page, await start(few), { path: PAGE });
		await settled();
		await tabTo(button(page, 'Archive'));
		await page.keyboard.press('Enter');
		await expect(line(page)).toContainText(LINE);
		await expect(button(page, 'Keep location')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(question(page)).toHaveCount(0);
		await expect(button(page, 'Archive')).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(button(page, 'Archive location')).toBeEnabled();
		await tabTo(line(page));
		await tabTo(button(page, 'Archive location'));
		await page.keyboard.press('Enter');
		await expect(page.getByText(`${used.name} archived`)).toBeVisible();
	});

	test(`the question keeps its place and size when the numbers come at ${width} px`, async ({
		page,
		start
	}) => {
		await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
		await page.setViewportSize({ width, height: 900 });
		const { answer, settled } = await open(page, await start(few), {
			path: PAGE,
			held: ['RoomCount']
		});
		await settled();
		await stopClock(page);
		await button(page, 'Archive').click();
		await expect
			.poll(async () => {
				await page.clock.runFor(100);
				return standing(page).count();
			})
			.toBe(1);
		await standsStill(page);
		await expect(line(page)).toContainText('rooms name this location, of them open');
		await expect(button(page, 'Archive location')).toBeDisabled();
		const before = await placeOf(page);
		answer();
		await expect
			.poll(async () => {
				await page.clock.runFor(10);
				return line(page).textContent();
			})
			.toContain(LINE);
		expect(await placeOf(page)).toEqual(before);
	});
}

test('one press on the line opens the list of these rooms beside the question', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start(few), { path: PAGE });
	await settled();
	await button(page, 'Archive').click();
	const opens = page.context().waitForEvent('page');
	await line(page).click();
	const list = await opens;
	await expect(list.locator('tbody tr')).toHaveCount(HERE);
	await expect(question(page)).toBeVisible();
});

test('a location that no room names is archived by one press, and Undo brings it back', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start(few), { path: `/locations/${unused.id}` });
	await settled();
	await stopClock(page);
	const sent = page.waitForRequest((request) =>
		(request.postData() ?? '').includes('"tag":"ArchiveLocation"')
	);
	await button(page, 'Archive').click();
	await sent;
	await page.clock.resume();
	await expect(page.getByText(`${unused.name} archived`)).toBeVisible();
	await expect(question(page, unused)).toHaveCount(0);
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(page.getByText(`${unused.name} is restored`)).toBeVisible();
});

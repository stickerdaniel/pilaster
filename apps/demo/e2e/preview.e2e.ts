import { expect, type Page } from '@playwright/test';
import { manifest, open, set, standsStill, tabTo, test, visit } from './demo.ts';

const LONG_NAME = 'Amber Lab with two fume hoods and a sink behind the door';
const { roomId: ROOM, name: ROOM_NAME } = manifest.R4;
const PAUSE = 500;

const card = (page: Page) => page.locator('[data-slot=preview-card-content]');
const row = (page: Page, index: number) => page.locator('tbody tr').nth(index);
const room = (page: Page, index: number) =>
	row(page, index).getByRole('cell').nth(1).locator('span').first();

const roomReads = (page: Page) => {
	const reads: string[] = [];
	page.on('request', (request) => {
		if ((request.postData() ?? '').includes('"tag":"RoomDetails"')) reads.push(request.url());
	});
	return reads;
};

const stopTime = async (page: Page) =>
	page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

const middleOf = async (target: ReturnType<typeof card>) => {
	const box = await target.boundingBox();
	if (!box) throw new Error('nothing is shown there');
	return { ...box, x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('a name shows its record beside it, and the pointer moves into the card', async ({
	page,
	few
}) => {
	const reads = roomReads(page);
	await page.clock.install();
	await open(page, few);
	await room(page, 1).hover();
	await expect(card(page)).toBeVisible();
	await page.mouse.move(5, 5);
	await expect(card(page)).toHaveCount(0);
	reads.length = 0;
	await stopTime(page);
	await room(page, 0).hover();
	await page.clock.runFor(PAUSE - 200);
	await expect(card(page)).toHaveCount(0);
	expect(reads).toHaveLength(0);
	await page.clock.resume();
	await expect(card(page)).toContainText('Capacity');
	await standsStill(page);
	expect((await card(page).boundingBox())?.width).toBe(304);
	await expect.poll(() => reads.length).toBe(1);
	expect(new URL(page.url()).pathname).toBe('/bookings');

	const { x, y } = await middleOf(card(page));
	await page.mouse.move(x, y, { steps: 8 });
	await page.waitForTimeout(PAUSE + 200);
	await expect(card(page)).toBeVisible();
	await page.mouse.move(5, 5, { steps: 4 });
	await expect(card(page)).toHaveCount(0);

	await room(page, 0).hover();
	await expect(card(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(card(page)).toHaveCount(0);
	await expect(row(page, 0)).toBeVisible();

	await room(page, 1).hover();
	await expect(card(page)).toBeVisible();
	await room(page, 1).click();
	await expect(page).toHaveURL(/\/bookings\/\w+/);
	await expect(card(page)).toHaveCount(0);
});

test('moving over ten names asks for no room', async ({ page, full }) => {
	const reads = roomReads(page);
	await page.clock.install();
	await open(page, full);
	await room(page, 0).hover();
	await expect(card(page)).toBeVisible();
	await page.mouse.move(5, 5);
	await expect(card(page)).toHaveCount(0);
	reads.length = 0;
	const { x, y } = await middleOf(room(page, 0));
	await stopTime(page);
	for (let index = 0; index < 10; index += 1) {
		await page.mouse.move(x, y + index * 49);
		await page.clock.runFor(60);
	}
	await page.mouse.move(5, 5);
	await page.clock.resume();
	await page.waitForTimeout(PAUSE + 200);
	expect(reads).toHaveLength(0);
	await expect(card(page)).toHaveCount(0);

	await row(page, 0).getByRole('cell').nth(3).getByText(/^Team/).hover();
	await page.waitForTimeout(PAUSE + 200);
	await expect(card(page)).toHaveCount(0);

	await room(page, 0).hover();
	await expect(card(page)).toBeVisible();
	await expect.poll(() => reads.length).toBe(1);
});

test('the card keeps its size when the answer arrives', async ({ page, few }) => {
	const { answer } = await open(page, few, { held: ['RoomDetails'] });
	await room(page, 0).hover();
	await expect(card(page)).toContainText('Capacity');
	await expect(card(page)).not.toContainText('Photo studio');
	await standsStill(page);
	const waiting = await card(page).boundingBox();
	answer();
	await expect(card(page)).toContainText('Photo studio');
	expect(await card(page).boundingBox()).toEqual(waiting);
});

test('a formatted text that nobody has written leaves no blank lines in the card', async ({
	page,
	start
}) => {
	const heights: Array<number | undefined> = [];
	for (const oldText of ['', '<p>One</p><p>Two</p><p>Three</p>']) {
		const locations = set.locations.map((each) => ({ ...each, oldText }));
		await open(page, await start({ ...set, bookings: [], locations }), { path: `/rooms/${ROOM}` });
		await page.locator('dl').getByRole('link').first().hover();
		const text = card(page).getByRole('definition').nth(3);
		await expect(text).toHaveText(oldText === '' ? '-' : /One\s*Two\s*Three/);
		await standsStill(page);
		heights.push((await text.boundingBox())?.height);
	}
	expect(heights).toEqual([24, 76]);
});

test('a person reads once that the preview did not arrive, and closes the message', async ({
	page,
	few
}) => {
	await page.route('**/assets/preview-cards-*.js', (route) => route.abort());
	await open(page, few);
	const message = page.locator('[data-slot=toast]');
	await room(page, 1).hover();
	await expect(message).toContainText('The preview did not arrive');
	await expect(message).toContainText('Reload the page to see it.');
	await expect(message.getByRole('button')).toHaveCount(1);
	await message.getByRole('button', { name: 'Close' }).click();
	await expect(message).toHaveCount(0);
	const failed = page.waitForEvent('requestfailed');
	await room(page, 2).hover();
	await failed;
	await page.waitForTimeout(2 * PAUSE);
	expect(await message.count()).toBe(0);
	await page.unroute('**/assets/preview-cards-*.js');
	await page.reload();
	await room(page, 1).hover();
	await expect(card(page)).toBeVisible();
});

test('the card stays inside the window, and a scroll closes it', async ({ page, start }) => {
	const rooms = set.rooms.map((room) => ({ ...room, name: LONG_NAME }));
	await open(page, await start({ ...set, rooms }));
	for (const [width, height, index] of [
		[1440, 900, 8],
		[700, 460, 2],
		[390, 800, 3]
	] as const) {
		await page.setViewportSize({ width, height });
		await page.mouse.move(1, 1);
		await expect(card(page)).toHaveCount(0);
		await room(page, index).hover();
		await expect(card(page)).toContainText(LONG_NAME);
		await expect(card(page)).toBeInViewport({ ratio: 1 });
		await expect(page.locator('[data-slot=tooltip-content]')).toBeHidden();
		const outside = await card(page).evaluate((node) => {
			const { right } = node.getBoundingClientRect();
			return [...node.querySelectorAll('*')].filter(
				(each) => each.getBoundingClientRect().right > right
			).length;
		});
		expect(outside).toBe(0);
		await page.locator('[data-slot=table-container]').evaluate((list) => list.scrollBy(0, 4));
		await expect(card(page)).toHaveCount(0);
	}
});

test('a scroll that moves other names under the pointer leaves no card', async ({ page, few }) => {
	await open(page, few);
	await room(page, 0).hover();
	await expect(card(page)).toContainText('Photo studio');
	await room(page, 1).evaluate((name) => {
		const over = () => new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' });
		document.dispatchEvent(new Event('scroll'));
		name.dispatchEvent(over());
		name.closest('tr')?.dispatchEvent(over());
	});
	await expect(card(page)).toHaveCount(0);
	await page.waitForTimeout(PAUSE + 200);
	await expect(card(page)).toHaveCount(0);
});

test('a touch opens the record, and a finger that rests on a name opens nothing', async ({
	browser,
	few
}) => {
	const context = await browser.newContext({
		hasTouch: true,
		viewport: { width: 390, height: 800 }
	});
	const page = await context.newPage();
	const reads = roomReads(page);
	await open(page, few);
	const rest = async () => {
		await room(page, 0).dispatchEvent('pointerover', { pointerType: 'touch' });
		await page.waitForTimeout(PAUSE + 200);
		await expect(card(page)).toHaveCount(0);
	};
	await rest();
	await room(page, 1).hover();
	await page.mouse.move(1, 1);
	await rest();
	await room(page, 0).tap();
	await expect(page).toHaveURL(/\/bookings\/\w+/);
	await page.waitForTimeout(PAUSE + 200);
	await expect(card(page)).toHaveCount(0);
	expect(reads).toHaveLength(0);
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await context.close();
});

test('the keyboard gets the card at a link and no new stop in a list', async ({ page, few }) => {
	await open(page, few);
	const code = row(page, 0).getByRole('link');
	await tabTo(code);
	await page.keyboard.press('Tab');
	await expect(row(page, 0).getByRole('button', { name: /^Actions/ })).toBeFocused();

	await page.setViewportSize({ width: 390, height: 380 });
	await visit(page, `/rooms/${ROOM}`);
	await expect(page.getByRole('heading', { level: 1, name: ROOM_NAME })).toBeVisible();
	const link = page.locator('dl').getByRole('link').first();
	await expect(link).toHaveAccessibleName('Amber Terrace');
	await expect(link).not.toBeInViewport();
	await tabTo(link);
	await expect(card(page)).toContainText('Level 3, wing A');
	await expect(link).toHaveAccessibleName('Amber Terrace');
	await expect(link).toHaveAccessibleDescription('');
	await expect(page.getByText('Level 3, wing A').and(page.getByRole('definition'))).toHaveCount(0);

	await page.keyboard.press('Escape');
	await expect(card(page)).toHaveCount(0);
	await expect(link).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Tab');
	await expect(card(page)).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(card(page)).toHaveCount(0);
	await tabTo(link);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('heading', { level: 1, name: 'Amber Terrace' })).toBeVisible();
	await page.waitForTimeout(PAUSE + 200);
	await expect(card(page)).toHaveCount(0);
});

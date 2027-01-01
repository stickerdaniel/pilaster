import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { generateFixtures } from '../src/fixtures.ts';
import { open, tabTo, test } from './demo.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ZONE = 'Pacific/Kiritimati';
const { set } = Effect.runSync(generateFixtures(Math.floor(Date.now() / HOUR) * HOUR, 1000));
const VIEWPORTS = [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
];
test.use({ timezoneId: ZONE });

const spansOf = (days: number) => {
	const now = Date.now();
	const times = [now - 2 * days * DAY, now - days * DAY, now];
	const year = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: ZONE });
	const isOneYear = new Set(times.map((time) => year.format(time))).size === 1;
	const day = new Intl.DateTimeFormat('en', {
		month: 'short',
		day: 'numeric',
		...(!isOneYear && { year: 'numeric' }),
		timeZone: ZONE
	});
	const [before, start, end] = times.map((time) => day.format(time));
	return `${start} to ${end} compared with ${before} to ${start}`;
};

const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const card = (page: Page, name: string) =>
	page
		.locator('main')
		.locator('ul > li, section')
		.filter({ has: link(page, name) });
const numberOn = async (page: Page, name: string) => {
	await expect(page.locator('main [aria-busy]')).toHaveCount(0);
	await expect(card(page, name)).toContainText(/\d/);
	const text = await card(page, name).innerText();
	return Number(/[\d,]+/.exec(text)?.[0].replaceAll(',', ''));
};

for (const viewport of VIEWPORTS) {
	test(`the keyboard alone changes the period, opens the records and the rest of the parts at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(viewport);
		await open(page, await start(set), { path: '/' });
		await expect(page).toHaveURL(/\/overview$/);
		await expect(page.getByText(spansOf(30))).toBeVisible();
		const month = await numberOn(page, 'Bookings held');

		const period = page.getByRole('combobox', { name: 'Period' });
		await tabTo(period);
		await page.keyboard.press('Enter');
		await expect(page.getByRole('option', { name: 'Last 30 days' })).toBeFocused();
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/overview\?period=last\+7\+days$/);
		await expect(page.getByText(spansOf(7))).toBeVisible();
		const week = await numberOn(page, 'Bookings held');
		expect(week).toBeLessThan(month);

		await page.reload();
		await expect(period).toHaveText('Last 7 days');
		await expect(page.getByText(spansOf(7))).toBeVisible();
		expect(await numberOn(page, 'Bookings held')).toBe(week);

		await tabTo(link(page, 'Bookings held'));
		await page.keyboard.press('Enter');
		await expect(page.getByText(`${week} bookings`, { exact: true })).toHaveCount(1);
		await expect(page).toHaveURL(/\/bookings\?/);
		await page.goBack();
		await expect(period).toHaveText('Last 7 days');
		expect(await numberOn(page, 'Bookings held')).toBe(week);

		const rooms = card(page, 'Bookings held per room');
		const parts = rooms.locator('li a');
		await expect(parts).toHaveCount(5);
		const rest = rooms.getByRole('button', { name: /^\d+ more$/ });
		const folded = Number.parseInt(await rest.innerText(), 10);
		await tabTo(rest);
		await page.keyboard.press('Enter');
		await expect(rest).toHaveAttribute('aria-expanded', 'true');
		await expect(rest).toBeFocused();
		await expect(parts).toHaveCount(5 + folded);
	});

	test(`nothing on the dashboard moves when its numbers arrive at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(viewport);
		const { answer } = await open(page, await start(set), {
			path: '/overview',
			held: ['BookingTally', 'RepairTally', 'PartTally', 'RepairPage', 'RepairCount']
		});
		const parts = card(page, 'Bookings held per room');
		await expect(parts).toBeVisible();
		const places = () =>
			page
				.locator('main :is(h1, h2, ul > li:has(h2), section, [role=combobox])')
				.evaluateAll((nodes) =>
					nodes.map((node) => {
						const { x, y, width, height } = node.getBoundingClientRect();
						return { x, y, width, height };
					})
				);
		await page.evaluate(() => document.fonts.ready);
		const before = await places();
		expect(before).toHaveLength(24);
		answer();
		await expect(parts.locator('li a')).toHaveCount(5);
		await expect(card(page, 'Overdue').locator('li a')).toHaveCount(5);
		await expect(card(page, 'Overdue').getByRole('link', { name: /^Show all/ })).toBeVisible();
		await expect(page.getByRole('slider')).toHaveCount(1);
		await expect(page.getByText(spansOf(30))).toBeVisible();
		expect(await places()).toEqual(before);
	});
}

const chart = (page: Page) => card(page, 'Bookings held over time').getByRole('slider');
const columnsOf = async (page: Page) => {
	const box = await chart(page).locator('xpath=../..').boundingBox();
	const { x = 0, y = 0, width = 0, height = 0 } = box ?? {};
	return (day: number) => ({ x: x + (width * (day + 0.5)) / 30, y: y + height / 2 });
};
const dayAt = (index: number) =>
	new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: ZONE }).format(
		Date.now() - (29 - index) * DAY
	);
const says = (page: Page, day: number) =>
	expect(card(page, 'Bookings held over time')).toContainText(
		new RegExp(`${dayAt(day)}(, \\d{4})?, \\d+ bookings?`)
	);

test('the page stays in place on a phone when the numbers above are drawn anew', async ({
	page,
	full
}) => {
	await page.setViewportSize({ width: 390, height: 480 });
	await open(page, full, { path: '/overview' });
	await numberOn(page, 'Bookings held');
	const { before, after } = await page.evaluate(async () => {
		const frame = () => new Promise((done) => requestAnimationFrame(done));
		const numbers = document.querySelector('main ul');
		const chart = document.querySelector('main section h2');
		const top = () => chart?.getBoundingClientRect().top;
		document.querySelector('[data-scroll="content"]')?.scrollTo(0, 400);
		const before = top();
		numbers?.parentNode?.insertBefore(numbers, numbers.nextSibling);
		for (let drawn = 0; drawn < 4; drawn++) await frame();
		return { before, after: top() };
	});
	expect(before).toBeDefined();
	expect(after).toBe(before);
});

test('the chart is one stop of the keyboard, and a day tells its number to the keys and the mouse', async ({
	page,
	start
}) => {
	await open(page, await start(set), { path: '/overview' });
	await expect(chart(page)).toBeVisible();
	await tabTo(link(page, 'Bookings held over time'));
	await page.keyboard.press('Tab');
	await expect(chart(page)).toBeFocused();
	await says(page, 29);
	await page.keyboard.press('ArrowLeft');
	await says(page, 28);
	await page.keyboard.press('Home');
	await says(page, 0);
	await page.keyboard.press('Tab');
	await expect(link(page, 'Overdue')).toBeFocused();

	const at = await columnsOf(page);
	for (const day of [12, 0, 29]) {
		await page.mouse.move(at(day).x, at(day).y);
		await says(page, day);
	}
	await page.mouse.move(0, 0);
	await expect(card(page, 'Bookings held over time')).not.toContainText(/\d bookings?$/m);
});

for (const colorScheme of ['light', 'dark'] as const)
	test(`a status has one color in the list and in its bar in the ${colorScheme} look`, async ({
		page,
		start
	}) => {
		await page.emulateMedia({ colorScheme });
		await open(page, await start(set), { path: '/overview' });
		const status = card(page, 'Bookings per status').getByRole('link', { name: 'Confirmed' });
		const bar = status.locator('span > span');
		const color = await bar.evaluate((node) => getComputedStyle(node).backgroundColor);
		await status.click();
		const badge = page
			.getByRole('cell', { name: 'Confirmed' })
			.first()
			.locator('[data-slot=badge]');
		await expect(badge).toHaveCSS('color', color);
	});

test('the help of a number opens on hover and on focus', async ({ page, start }) => {
	await open(page, await start(set), { path: '/overview' });
	const help = page.getByRole('tooltip');
	const about = page.getByRole('button', { name: 'About Bookings held' });
	await about.hover();
	await expect(help).toHaveText('Confirmed bookings that ended in the chosen days.');
	await page.mouse.move(0, 0);
	await expect(help).toHaveCount(0);
	await tabTo(about);
	await expect(help).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(help).toHaveCount(0);
	await expect(page).toHaveURL(/\/overview$/);
});

test('a person reads why the menu and the card count the requested bookings differently', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start(set), { path: '/overview' });
	await settled(/\/assets\//);
	const requested = set.bookings.filter(({ status }) => status === 'requested').length;
	await expect(
		page
			.getByRole('navigation', { name: 'Menu' })
			.getByRole('link', { name: `Bookings ${requested} waiting` })
	).toBeVisible();
	expect(await numberOn(page, 'Future requests')).toBeLessThan(requested);
	await page.getByRole('button', { name: 'About Future requests' }).hover();
	await expect(page.getByRole('tooltip')).toHaveText(
		'Requested bookings whose time is not over yet. The menu counts the past ones too.'
	);
});

test('the keyboard reaches the link in the help of a number, and Escape leads back', async ({
	page,
	start
}) => {
	await open(page, await start(set), { path: '/overview' });
	const about = page.getByRole('button', { name: 'About Coins for repairs' });
	const help = page.getByRole('dialog', { name: 'About Coins for repairs' });
	await tabTo(about);
	await page.keyboard.press('Enter');
	await expect(help).toContainText('The cost of all repairs, open and done.');
	await expect(help.getByRole('link', { name: 'House rules' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(help).toHaveCount(0);
	await expect(about).toBeFocused();
	await expect(page).toHaveURL(/\/overview$/);
	await page.keyboard.press('Enter');
	await expect(help.getByRole('link', { name: 'House rules' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/house-rules$/);
	await expect(help).toHaveCount(0);
});

test.describe('with a finger', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

	test('a finger reads the day below it and scrolls the page over the chart', async ({
		page,
		start
	}) => {
		await open(page, await start(set), { path: '/overview' });
		await chart(page).scrollIntoViewIfNeeded();
		const at = await columnsOf(page);
		for (const day of [3, 20, 29]) {
			await page.touchscreen.tap(at(day).x, at(day).y);
			await says(page, day);
		}
		await expect(chart(page).locator('xpath=../..')).toHaveCSS('touch-action', 'pan-y');
		await expect(page).toHaveURL(/\/overview$/);
	});

	test('the help of a number opens at a tap, and the rest of the card opens the list', async ({
		page,
		start
	}) => {
		await open(page, await start(set), { path: '/overview' });
		await page.getByRole('button', { name: 'About Bookings held' }).tap();
		await expect(page.getByRole('tooltip')).toBeVisible();
		await expect(page).toHaveURL(/\/overview$/);
		await card(page, 'Declined bookings').tap({ position: { x: 20, y: 100 } });
		await expect(page).toHaveURL(/\/bookings\?status=declined&end=last\+30\+days$/);
	});
});

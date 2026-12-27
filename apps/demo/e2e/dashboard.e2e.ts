import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { generateFixtures } from '../src/fixtures.ts';
import { open, test } from './demo.ts';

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

const tabTo = async (page: Page, target: Locator) => {
	for (let presses = 0; presses < 40; presses++) {
		if (await target.evaluate((node) => node === document.activeElement)) return;
		await page.keyboard.press('Tab');
	}
	await expect(target).toBeFocused();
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
		await tabTo(page, period);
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

		await tabTo(page, link(page, 'Bookings held'));
		await page.keyboard.press('Enter');
		await expect(page.getByText(`${week} bookings`, { exact: true })).toHaveCount(1);
		await expect(page).toHaveURL(/\/bookings\?/);
		await page.goBack();
		await expect(period).toHaveText('Last 7 days');
		expect(await numberOn(page, 'Bookings held')).toBe(week);

		const parts = card(page, 'Bookings held per room').locator('li a');
		await expect(parts).toHaveCount(5);
		const rest = page.getByRole('button', { name: /^\d+ more$/ });
		const folded = Number.parseInt(await rest.innerText(), 10);
		await tabTo(page, rest);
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
			held: ['BookingTally', 'RepairTally']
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
		expect(before).toHaveLength(12);
		answer();
		await expect(parts.locator('li a')).toHaveCount(5);
		await expect(page.getByText(spansOf(30))).toBeVisible();
		expect(await places()).toEqual(before);
	});
}

test('the help of a number opens on hover and on focus', async ({ page, start }) => {
	await open(page, await start(set), { path: '/overview' });
	const help = page.getByRole('tooltip');
	const about = page.getByRole('button', { name: 'About Bookings held' });
	await about.hover();
	await expect(help).toHaveText('Confirmed bookings that ended in the chosen days.');
	await page.mouse.move(0, 0);
	await expect(help).toHaveCount(0);
	await tabTo(page, about);
	await expect(help).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(help).toHaveCount(0);
	await expect(page).toHaveURL(/\/overview$/);
});

test.describe('with a finger', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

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

import { expect, type Page } from '@playwright/test';
import { open, set, test } from './demo.ts';

const WEEK = 7 * 24 * 3_600_000;
const LIST = '/bookings?status=confirmed';
const few = { ...set, bookings: set.bookings.slice(0, 120) };

const scroller = (page: Page) => page.locator('[data-slot=content]');
const table = (page: Page) => page.locator('[data-slot=table-container]');
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const offsets = (page: Page) =>
	Promise.all([scroller(page), table(page)].map((area) => area.evaluate((node) => node.scrollTop)));

const isFreeAWeekLater = (code: string) => {
	const booking = set.bookings.find((each) => each.code === code);
	return (
		booking !== undefined &&
		!set.bookings.some(
			({ roomId, start, end }) =>
				roomId === booking.roomId && start < booking.end + WEEK && end > booking.start + WEEK
		)
	);
};

const codesIn = async (page: Page) => {
	await expect(page.locator('tbody td').first()).toHaveText(/^BK-\d+$/);
	return page.locator('tbody tr td:first-child').allTextContents();
};

const repeatOnce = async (page: Page, code: string) => {
	await page.getByRole('button', { name: `Actions for ${code}`, exact: true }).click();
	await page.getByRole('menuitem', { name: 'Repeat', exact: true }).click();
	const count = page.getByLabel('New bookings');
	await count.fill('1');
	await count.press('Enter');
};

for (const viewport of [
	{ width: 1280, height: 480 },
	{ width: 390, height: 480 }
])
	test(`a repeated booking opens, and Back leads to the page of the list at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(viewport);
		await open(page, await start(few), { path: LIST });
		const [first = ''] = await codesIn(page);
		await page.getByRole('button', { name: 'Go to next page' }).click();
		await expect(page.locator('tbody td').first()).not.toHaveText(first);
		const list = page.url();
		const code = (await codesIn(page)).findLast(isFreeAWeekLater) ?? '';
		await page
			.getByRole('button', { name: `Actions for ${code}`, exact: true })
			.scrollIntoViewIfNeeded();
		const before = await offsets(page);
		expect(Math.max(...before)).toBeGreaterThan(0);
		const visits = await page.evaluate(() => history.length);

		await repeatOnce(page, code);
		await expect(page).toHaveURL(/\/bookings\/[^/?]+$/);
		await expect(heading(page)).toHaveText(/^BK-121/);
		const message = page.locator('[data-slot=toast]').filter({ hasText: `${code} repeated` });
		await expect(message).toBeInViewport({ ratio: 1 });
		await expect(page.getByRole('dialog', { name: /Repeat/ })).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
		expect(await page.evaluate(() => history.length)).toBe(visits + 1);

		await page.goBack();
		await expect(page).toHaveURL(list);
		await expect(
			page.getByRole('button', { name: `Actions for ${code}`, exact: true })
		).toBeInViewport();
		expect(await offsets(page)).toEqual(before);
		await expect(page.getByRole('dialog', { name: /Repeat/ })).toHaveCount(0);
	});

test('a lost answer opens the booking once, and a reload runs nothing again', async ({
	page,
	full
}) => {
	const sent: string[] = [];
	page.on('request', (request) => {
		const body = request.postData() ?? '';
		if (body.includes('"tag":"RepeatBooking"')) sent.push(body);
	});
	await open(page, full, { path: LIST });
	const code = (await codesIn(page)).find(isFreeAWeekLater) ?? '';
	const visits = await page.evaluate(() => history.length);
	const { promise: lost, resolve } = Promise.withResolvers<void>();
	let drops = true;
	await page.route('**/api/', async (route) => {
		if (!drops || !route.request().postData()?.includes('"tag":"RepeatBooking"'))
			return route.fallback();
		drops = false;
		await route.fetch();
		await route.abort('connectionreset');
		resolve();
	});
	await repeatOnce(page, code);
	await lost;
	await expect(heading(page)).toHaveText(/BK-1\d{3}/, { timeout: 15_000 });
	expect(sent).toHaveLength(2);
	expect(await page.evaluate(() => history.length)).toBe(visits + 1);
	const made = page.url();
	await page.reload();
	await expect(heading(page)).toHaveText(/BK-1\d{3}/);
	expect(page.url()).toBe(made);
	expect(sent).toHaveLength(2);
});

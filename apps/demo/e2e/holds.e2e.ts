import { expect, type Page, type Route } from '@playwright/test';
import { codeWith, holdBack, open, openBoard, test, three, unmetHolds, type Demo } from './demo.ts';

const [booking] = three.bookings as [(typeof three.bookings)[number]];
const list = (page: Page) => expect(page.getByRole('link', { name: booking.code })).toBeVisible();
const openList = async (page: Page, demo: Demo) => {
	await open(page, demo);
	await list(page);
};

test('a request that a test holds back counts', async ({ page, few }) => {
	const { held, release } = await holdBack(page, 'BookingPage');
	await open(page, few);
	await expect.poll(() => held.length).toBeGreaterThan(0);
	release();
	await list(page);
	expect(unmetHolds()).toEqual([]);
});

test('a name that no request has is told', async ({ page, few }) => {
	await holdBack(page, 'NoSuchPage');
	await openList(page, few);
	expect(unmetHolds()).toEqual(['NoSuchPage']);
});

test('one of two names that no request has is told', async ({ page, few }) => {
	const { answer } = await open(page, few, { held: ['BookingPage', 'NoSuchPage'] });
	answer();
	await list(page);
	expect(unmetHolds()).toEqual(['NoSuchPage']);
});

test('a route that passes each request on is told', async ({ page, few }) => {
	await page.route('**/api/', async (route) => {
		if (route.request().postData()?.includes('NoSuchPage')) return route.abort();
		return route.fallback();
	});
	await openList(page, few);
	expect(unmetHolds()).toEqual(['**/api/']);
});

test('a text that no loaded code has is told', async ({ page, few }) => {
	await page.route(codeWith('NoSuchText'), (route) => route.abort());
	await openList(page, few);
	expect(unmetHolds()).toEqual(['NoSuchText']);
});

test('a route that a test sets before it opens a board holds the code of the board', async ({
	page
}) => {
	const asked: string[] = [];
	const code = Promise.withResolvers<void>();
	await page.route('**/assets/*.js', async (route) => {
		asked.push(route.request().url());
		await code.promise;
		await route.fallback();
	});
	const opens = openBoard(page, '/places');
	await expect.poll(() => asked.length).toBeGreaterThan(0);
	await expect(page.getByText('Board 2.3')).toHaveCount(0);
	code.resolve();
	await opens;
	await expect(page.getByText('Board 2.3')).toBeVisible();
});

test('a route of another tab is told', async ({ page, context, few }) => {
	await openList(page, few);
	const other = await context.newPage();
	await other.route('**/no-such-file.js', (route) => route.abort());
	await openList(other, few);
	expect(unmetHolds()).toEqual(['**/no-such-file.js']);
});

test('a route ends with the handler that a test takes away', async ({ page, few }) => {
	const cut = (route: Route) => route.abort();
	await page.route('**/api/', cut);
	await page.unroute('**/api/', cut);
	await openList(page, few);
	expect(unmetHolds()).toEqual(['**/api/']);
});

test('a request that comes after the last line of a test counts', async ({ page, few }) => {
	await openList(page, few);
	await page.route('**/late.js', (route) => route.abort());
	await page.evaluate(() => setTimeout(() => void fetch('/late.js').catch(() => undefined), 1000));
});

test('a test that ends with such a route turns red', async ({ page }) => {
	test.fail();
	await page.route('**/no-such-file.js', (route) => route.abort());
});

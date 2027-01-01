import { expect, type Page } from '@playwright/test';
import { codeWith, holdBack, open, openBoard, test, type Demo } from './demo.ts';

const list = (page: Page) => expect(page.getByRole('table')).toBeVisible();
const openList = async (page: Page, demo: Demo) => {
	await open(page, demo);
	await list(page);
};

test('a test that holds a request back stays green', async ({ page, few }) => {
	const { held, release } = await holdBack(page, 'BookingPage');
	await open(page, few);
	await expect.poll(() => held.length).toBeGreaterThan(0);
	release();
	await list(page);
});

test.describe('a test that holds nothing turns red', () => {
	test.fail();

	test('with a name that no request has', async ({ page, few }) => {
		await holdBack(page, 'NoSuchPage');
		await openList(page, few);
	});

	test('with one of two names that no request has', async ({ page, few }) => {
		const { answer } = await open(page, few, { held: ['BookingPage', 'NoSuchPage'] });
		answer();
		await list(page);
	});

	test('with a route that passes each request on', async ({ page, few }) => {
		await page.route('**/api/', async (route) => {
			if (route.request().postData()?.includes('NoSuchPage')) return route.abort();
			return route.fallback();
		});
		await openList(page, few);
	});

	test('with a text that no loaded code has', async ({ page, few }) => {
		await page.route(codeWith('NoSuchText'), (route) => route.abort());
		await openList(page, few);
	});

	test('with a route that the one of a board hides', async ({ page }) => {
		await page.route('**/assets/*.js', (route) => route.abort());
		await openBoard(page, '/');
	});
});

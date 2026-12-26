import { expect, type Page } from '@playwright/test';
import { open, test } from './demo.ts';

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Bookings' });

test('the page follows the light and dark colors of the device', async ({ page, full }) => {
	const brightness = () =>
		page.evaluate(() => {
			const pixel = new OffscreenCanvas(1, 1).getContext('2d') as OffscreenCanvasRenderingContext2D;
			pixel.fillStyle = getComputedStyle(document.body).backgroundColor;
			pixel.fillRect(0, 0, 1, 1);
			return pixel.getImageData(0, 0, 1, 1).data[0];
		});
	await page.emulateMedia({ colorScheme: 'dark' });
	await open(page, full);
	await expect(heading(page)).toBeVisible();
	expect(await brightness()).toBeLessThan(60);
	await page.emulateMedia({ colorScheme: 'light' });
	await expect.poll(brightness).toBeGreaterThan(200);
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect.poll(brightness).toBeLessThan(60);
});

test('the first text already has its font', async ({ page, full }) => {
	await page.route('**/*.woff2', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 300));
		await route.continue();
	});
	await page.addInitScript(() => {
		new MutationObserver((_, watching) => {
			if (!document.querySelector('#app *')) return;
			watching.disconnect();
			Reflect.set(window, 'hadFont', document.fonts.check("1em 'Geist'"));
		}).observe(document, { childList: true, subtree: true });
	});
	await open(page, full, { live: true });
	await expect(heading(page)).toBeVisible();
	expect(await page.evaluate(() => Reflect.get(window, 'hadFont'))).toBe(true);
});

test('the page opens without its font', async ({ page, full }) => {
	await page.route('**/*.woff2', (route) => route.abort());
	await open(page, full, { live: true });
	await expect(heading(page)).toBeVisible();
});

test('a second tab has the folded lists of the first, and a sign-in of its own', async ({
	page,
	context,
	full
}) => {
	const path = '/rooms/4';
	const bookings = (tab: Page) => tab.getByRole('button', { name: 'Bookings', exact: true });
	await open(page, full, { live: true, path });
	await bookings(page).click();
	await expect(bookings(page)).toHaveAttribute('aria-expanded', 'false');
	const second = await context.newPage();
	await second.goto(`${full.url}${path}`);
	await expect(second.getByRole('heading', { name: 'Sign in' })).toBeVisible();
	await open(second, full, { live: true, path });
	await expect(bookings(second)).toHaveAttribute('aria-expanded', 'false');
});

import { expect, type Page } from '@playwright/test';
import { open, set, test } from './demo.ts';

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

test('a second tab opens signed in, with the folded lists of the first', async ({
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
	await expect(bookings(second)).toHaveAttribute('aria-expanded', 'false');
});

const signIn = (tab: Page) => tab.getByRole('alertdialog', { name: 'Sign in' });

test('a sign-out in one tab closes the other, and the next sign-in opens it again', async ({
	page,
	context,
	full
}) => {
	const title = (tab: Page) => tab.getByRole('heading', { level: 1 });
	const [room] = set.rooms;
	await open(page, full, { live: true, path: '/rooms' });
	await page.getByRole('link', { name: room?.name, exact: true }).click();
	await expect(title(page)).toHaveText(room?.name ?? '');
	const second = await context.newPage();
	await second.goto(`${full.url}/bookings`);
	await second.getByRole('link', { name: 'Sign out' }).click();
	await expect(signIn(second)).toBeVisible();
	await expect(signIn(page)).toBeVisible();
	await expect(page.locator('body')).not.toContainText(room?.name ?? '');
	await second.getByRole('combobox', { name: 'Person' }).click();
	await second.getByRole('option').first().click();
	await second.getByRole('button', { name: /^Sign in as/ }).click();
	await expect(title(second)).toHaveText('Dashboard');
	await expect(title(page)).toHaveText('Dashboard');
});

test('a tab that is still loading at the sign-out opens closed and asks for nothing', async ({
	page,
	context,
	full
}) => {
	await open(page, full, { live: true });
	await expect(heading(page)).toBeVisible();
	const token = await page.evaluate(
		() => JSON.parse(localStorage.getItem('admin/session') ?? '{}').token
	);
	const second = await context.newPage();
	const [asked, font] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	await second.route('**/*.woff2', async (route) => {
		asked.resolve();
		await font.promise;
		await route.continue();
	});
	const calls: Array<string | null> = [];
	second.on('request', (request) => calls.push(request.postData()));
	await second.goto(`${full.url}/bookings`, { waitUntil: 'commit' });
	await asked.promise;
	await page.getByRole('link', { name: 'Sign out' }).click();
	await expect(signIn(page)).toBeVisible();
	font.resolve();
	await expect(signIn(second)).toBeVisible();
	expect(calls.filter((body) => body?.includes(token))).toEqual([]);
	expect(await second.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test('a browser that blocks the data of the site opens the admin for the tab', async ({
	page,
	full
}) => {
	await page.addInitScript(() =>
		Object.defineProperty(window, 'localStorage', {
			get: () => {
				throw new DOMException('Access is denied for this document.', 'SecurityError');
			}
		})
	);
	await page.goto(`${full.url}/bookings`);
	await page.getByRole('combobox', { name: 'Person' }).click();
	await page.getByRole('option').first().click();
	await page.getByRole('button', { name: /^Sign in as/ }).click();
	await expect(heading(page)).toBeVisible();
});

import { expect, type Page } from '@playwright/test';
import { open, tabTo, test } from './demo.ts';

const SCRIPT = '**/assets/index-*.js';

const sentence = (page: Page) => page.getByRole('alert');
const again = (page: Page) => page.getByRole('button', { name: 'Load it again' });
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: 'Bookings' });

for (const [what, fail] of [
	['does not arrive', (page: Page) => page.route(SCRIPT, (route) => route.abort(), { times: 1 })],
	[
		'stops with a mistake',
		(page: Page) =>
			page.route(
				SCRIPT,
				(route) =>
					route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("broken")' }),
				{ times: 1 }
			)
	]
] as const)
	test(`a person reads that the app ${what}, and loads it again with the keyboard`, async ({
		page,
		few
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await fail(page);
		await open(page, few);
		await expect(sentence(page)).toHaveText(/^\s*This page did not arrive\.\s+Load it again\s*$/);
		await expect(sentence(page)).toBeInViewport({ ratio: 1 });
		expect((await again(page).boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await tabTo(again(page));
		await page.keyboard.press('Enter');
		await expect(heading(page)).toBeVisible();
		await expect(sentence(page)).toHaveCount(0);
	});

test('the sentence follows the light and dark colors of the device', async ({ page, few }) => {
	const brightness = async () => {
		const picture = (await page.screenshot()).toString('base64');
		return page.evaluate(async (picture) => {
			const image = new Image();
			image.src = `data:image/png;base64,${picture}`;
			await image.decode();
			const canvas = document.createElement('canvas');
			const pixels = canvas.getContext('2d') as CanvasRenderingContext2D;
			pixels.drawImage(image, 0, 0);
			return pixels.getImageData(2, 2, 1, 1).data[0];
		}, picture);
	};
	await page.route(SCRIPT, (route) => route.abort());
	await page.emulateMedia({ colorScheme: 'dark' });
	await open(page, few);
	await expect(sentence(page)).toBeVisible();
	expect(await brightness()).toBeLessThan(60);
	await page.emulateMedia({ colorScheme: 'light' });
	expect(await brightness()).toBeGreaterThan(200);
});

test('a person whose app has opened reads nothing of a mistake that comes later', async ({
	page,
	few
}) => {
	await page.route('**/assets/*.css', (route) => route.abort());
	await open(page, few);
	await expect(heading(page)).toBeVisible();
	const mistake = page.waitForEvent('pageerror');
	await page.evaluate(() => void setTimeout(() => Reflect.get(window, 'nothing').at()));
	await mistake;
	await expect(sentence(page)).toHaveCount(0);
});

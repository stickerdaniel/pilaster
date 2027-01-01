import { expect } from '@playwright/test';
import { open, test } from './demo.ts';
import { firstPixel } from './first-pixel.ts';

for (const [what, missing] of [
	['app', '**/assets/index-*.js'],
	['app and its styles', '**/assets/index-*']
] as const)
	test(`a page that waits for the ${what} has the light or dark color of the device`, async ({
		page,
		few
	}) => {
		await page.route(missing, (route) =>
			route.fulfill({
				contentType: route.request().url().endsWith('.css') ? 'text/css' : 'text/javascript',
				body: ''
			})
		);
		await page.emulateMedia({ colorScheme: 'dark' });
		await open(page, few);
		expect(await firstPixel(page)).toBeLessThan(60);
		await page.emulateMedia({ colorScheme: 'light' });
		await page.reload();
		expect(await firstPixel(page)).toBeGreaterThan(200);
	});

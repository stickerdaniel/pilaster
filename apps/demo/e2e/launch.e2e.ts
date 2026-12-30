import { expect } from '@playwright/test';
import { openBoard, test } from './demo.ts';

const SHOP = 'e2e/shop.html';

test('a call before the page has its records waits for them', async ({ page }) => {
	await openBoard(page, '/products', SHOP);
	await page.goto(page.url());
	expect(await page.evaluate(() => window.shop.products())).toEqual([]);
});

test('a call without a field names it at once', async ({ page }) => {
	await openBoard(page, '/products', SHOP);
	const mug = { id: 'mug', name: 'Mug', price: 4, supplierId: 'oak' } as never;
	await expect(page.evaluate((mug) => window.shop.add([mug]), mug)).rejects.toThrow(
		/Missing key[^]*"sku"/
	);
});

test('a page that cannot store its first records ends the test with the reason', async ({
	page
}) => {
	await page.addInitScript(() => {
		const random = crypto.getRandomValues.bind(crypto);
		crypto.getRandomValues = (values) => {
			if (window.started) throw new Error('There are no random numbers');
			return random(values);
		};
	});
	await expect(openBoard(page, '/products', SHOP)).rejects.toThrow('There are no random numbers');
});

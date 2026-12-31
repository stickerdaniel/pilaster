import { expect, type Page } from '@playwright/test';
import { manifest, open, test } from './demo.ts';

const LISTS = [
	{
		name: 'a list',
		path: '/bookings',
		listOn: (page: Page) => page.getByRole('main'),
		rows: 25,
		picked: '50'
	},
	{
		name: 'a list of a record',
		path: `/rooms/${manifest.R4.roomId}`,
		listOn: (page: Page) => page.getByRole('region', { name: 'Bookings', exact: true }),
		rows: 5,
		picked: '25'
	}
];

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	for (const { name, path, listOn, rows, picked } of LISTS)
		test(`a finger changes how many rows ${name} shows, beside the arrows`, async ({
			page,
			full
		}) => {
			await open(page, full, { path });
			const list = listOn(page);
			const links = list.locator('tbody a');
			await expect(links).toHaveCount(rows);
			const size = list.getByRole('combobox', { name: 'Rows per page' });
			const next = list.getByRole('button', { name: 'Go to next page' });
			await size.scrollIntoViewIfNeeded();
			await expect(size).toBeInViewport({ ratio: 1 });
			await expect(next).toBeInViewport({ ratio: 1 });
			const middle = async (part: typeof size) => {
				const box = await part.boundingBox();
				return box && Math.round(box.y + box.height / 2);
			};
			expect(await middle(size)).toBe(await middle(next));
			await size.tap();
			await page.getByRole('option', { name: picked, exact: true }).tap();
			await expect(links).toHaveCount(Number(picked));
			await expect(size).toHaveText(picked);
			const root = page.locator('html');
			expect(await root.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
		});
});

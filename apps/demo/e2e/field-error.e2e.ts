import { expect, type Locator } from '@playwright/test';
import { partsChange } from '#repo/core';
import { BACKDROP, FIRST, LAMP, RING, STAND } from '../src/testing/studio.ts';
import { open, openBoard, test, three } from './demo.ts';

const colorOf = (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).color);
const nameOf = (place: Locator, text: string) =>
	place.locator('label, p').filter({ hasText: new RegExp(`^${text}`) });

test('the label of a field with an error is red, and those around it stay dark', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start(three), { path: '/locations/new' });
	await settled();
	const form = page.getByRole('main');
	const dark = await colorOf(nameOf(form, 'Name'));
	await page.getByRole('textbox', { name: 'Street and number' }).fill('Harbour Road 1');
	await page.getByRole('button', { name: 'Create location' }).click();
	const red = await colorOf(page.getByText('Enter a name.'));
	expect(red).not.toBe(dark);
	for (const wrong of ['Name', 'City'])
		await expect(nameOf(form, wrong), wrong).toHaveCSS('color', red);
	for (const right of ['Floor', 'Delivery address', 'Street and number', 'Postal code'])
		await expect(nameOf(form, right), right).toHaveCSS('color', dark);
});

test('a list with an error colors its own name and leaves its lines dark', async ({ page }) => {
	const four = [LAMP, BACKDROP, RING, STAND];
	await openBoard(page, '/studios/s', 'e2e/studio.html');
	await expect(page.getByRole('heading', { level: 1, name: 'Amber Studio' })).toBeVisible();
	await page.evaluate(
		([more, fewer]) =>
			window.house
				.change({ kind: 'meeting', extras: more })
				.then(() => window.house.change({ kind: 'photo', extras: fewer })),
		[partsChange(FIRST.extras, four), partsChange(four, [RING])] as const
	);
	const back = page.getByRole('button', { name: /^Go back to this/ });
	await expect(back).toHaveCount(2);
	await back.first().click();
	const dialog = page.getByRole('dialog', { name: /^Go back to / });
	await dialog.getByRole('checkbox', { name: 'Kind' }).click();
	await page.getByRole('button', { name: 'Bring back 1 value', exact: true }).click();
	const list = dialog.getByRole('group', { name: 'Extras' });
	const error = list.getByText('A photo studio has at most 3 extras.');
	await expect(error).toBeVisible();
	const red = await colorOf(error);
	await expect(nameOf(list, 'Extras')).toHaveCSS('color', red);
	const lines = list.getByRole('listitem');
	await expect(lines).toHaveCount(4);
	for (const line of await lines.all()) await expect(line).not.toHaveCSS('color', red);
});

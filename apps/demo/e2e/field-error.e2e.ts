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
	await openBoard(page, '/studios/s', 'e2e/studio.html');
	await expect(page.getByRole('heading', { level: 1, name: 'Amber Studio' })).toBeVisible();
	const extras = partsChange(FIRST.extras, [LAMP, BACKDROP, RING, STAND]);
	await page.evaluate((extras) => window.house.change({ extras }), extras);
	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	const list = page.getByRole('group', { name: /^Extras/ });
	const dark = await colorOf(nameOf(list, 'Extras'));
	await page.getByRole('combobox', { name: 'Kind' }).click();
	await page.getByRole('option', { name: 'Photo studio' }).click();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	const red = await colorOf(list.getByText('A photo studio has at most 3 extras.'));
	expect(red).not.toBe(dark);
	await expect(nameOf(list, 'Extras')).toHaveCSS('color', red);
	await expect(nameOf(page.getByRole('region', { name: 'Equipment' }), 'Price factor')).toHaveCSS(
		'color',
		dark
	);
	const lines = list.getByRole('listitem');
	await expect(lines).toHaveCount(4);
	for (const line of await lines.all()) await expect(line).toHaveCSS('color', dark);
});

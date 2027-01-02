import { expect, type Locator } from '@playwright/test';
import { partsChange } from '#repo/core';
import { BACKDROP, FIRST, LAMP, RING, STAND } from '../src/testing/studio.ts';
import { open, openBoard, set, test, three } from './demo.ts';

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

test('the tools above a wrong text stay dark', async ({ page, start }) => {
	const path = `/repairs/${set.repairs[0]?.id}/edit`;
	const { settled } = await open(page, await start(three), { path });
	await settled();
	const tool = page.getByRole('button', { name: 'Bold' });
	const dark = await colorOf(tool);
	await page.getByRole('textbox', { name: /^Description/ }).click();
	await page.keyboard.insertText('a'.repeat(1001));
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	const red = await colorOf(page.getByText('Shorten this to 1,000 characters.'));
	await expect(nameOf(page.getByRole('main'), 'Description')).toHaveCSS('color', red);
	await expect(tool).toHaveCSS('color', dark);
	expect(red).not.toBe(dark);
});

test('a list with an error colors its own name and leaves its lines dark', async ({ page }) => {
	await openBoard(page, '/studios/s', 'e2e/studio.html');
	await expect(page.getByRole('heading', { level: 1, name: 'Amber Studio' })).toBeVisible();
	const extras = partsChange(FIRST.extras, [LAMP, BACKDROP, RING, STAND]);
	await page.evaluate((extras) => window.house.change({ extras }), extras);
	await expect(page.getByRole('cell', { name: STAND.name })).toBeVisible();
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

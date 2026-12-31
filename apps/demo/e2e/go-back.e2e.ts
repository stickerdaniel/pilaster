import { expect, type Page } from '@playwright/test';
import { partsChange } from '#repo/core';
import { BACKDROP, FIRST, LAMP, RING, STAND } from '../src/testing/studio.ts';
import { openBoard, test } from './demo.ts';

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Go back to / });
const back = (page: Page) => page.getByRole('button', { name: /^Go back to this/ });
const capacity = (page: Page) => dialog(page).getByRole('spinbutton', { name: 'Capacity' });
const stored = (page: Page) => page.evaluate(() => window.house.stored());

const openStudio = async (page: Page) => {
	await openBoard(page, '/studios/s', 'e2e/studio.html');
	await expect(page.getByRole('heading', { level: 1, name: 'Amber Studio' })).toBeVisible();
	await expect(back(page)).toHaveCount(0);
	await page.evaluate(() =>
		window.house.change({ capacity: 4, priceFactor: 1.5, kind: 'photo' }, 'reception')
	);
	await expect(back(page)).toHaveCount(1);
};

test('a person goes back with the keyboard, corrects a refused value and lands on the page', async ({
	page
}) => {
	const loaded: string[] = [];
	page.on('request', (request) => loaded.push(new URL(request.url()).pathname));
	const dialogCode = () => loaded.filter((path) => path.includes('/go-back'));
	await openStudio(page);
	expect(dialogCode()).toEqual([]);
	await back(page).focus();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Bring back 3 values')).toBeFocused();
	expect(dialogCode()).toHaveLength(1);

	const boxOfKind = dialog(page).getByRole('checkbox', { name: 'Kind' });
	await boxOfKind.focus();
	await page.keyboard.press('Space');
	await expect(boxOfKind).not.toBeChecked();
	await expect(dialog(page).getByRole('status')).toHaveText('Kind will stay Photo studio.');
	await expect
		.poll(async () => {
			const cancel = await button(page, 'Cancel').boundingBox();
			const submit = await button(page, 'Bring back 2 values').boundingBox();
			return cancel && submit && cancel.y - submit.y;
		})
		.toBe(0);

	await button(page, 'Correct capacity').focus();
	await page.keyboard.press('Enter');
	await expect(capacity(page)).toBeFocused();
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.type('11');
	await expect(dialog(page).getByRole('status')).toContainText('Capacity will become 11.');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toBeVisible();
	await expect(capacity(page)).toHaveValue('12');

	await page.keyboard.press('Enter');
	await expect(dialog(page).getByRole('alert')).toHaveText(
		'A photo studio holds at most 10 people.'
	);
	await expect(capacity(page)).toBeFocused();
	await expect(button(page, 'Bring back 1 value')).toBeEnabled();
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeVisible();
	expect(await stored(page)).toMatchObject({ capacity: 4, priceFactor: 1.5 });

	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.type('10');
	await expect(button(page, 'Bring back 2 values')).toBeEnabled();
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeHidden();
	await expect(page.getByText('Amber Studio saved')).toBeVisible();
	expect(await stored(page)).toMatchObject({ capacity: 10, priceFactor: 1.25, kind: 'photo' });
	await expect
		.poll(() => page.evaluate(() => document.activeElement?.closest('main') !== null))
		.toBe(true);
	expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
});

test('Escape closes the dialog, and asks once a person has corrected a value', async ({ page }) => {
	await openStudio(page);
	await back(page).click();
	await expect(button(page, 'Bring back 3 values')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toBeHidden();
	await expect(back(page)).toBeFocused();

	await back(page).click();
	await button(page, 'Correct price factor').click();
	const factor = dialog(page).getByRole('spinbutton', { name: 'Price factor' });
	await expect(factor).toBeFocused();
	await factor.fill('1.1');
	await button(page, 'Cancel').click();
	await expect(page.getByRole('alertdialog')).toBeVisible();
	await button(page, 'Discard').click();
	await expect(dialog(page)).toBeHidden();
	expect(await stored(page)).toMatchObject({ capacity: 4, priceFactor: 1.5 });
});

test('a second Enter after a conflict saves nothing', async ({ page }) => {
	await openStudio(page);
	await back(page).click();
	await expect(button(page, 'Bring back 3 values')).toBeFocused();
	await page.evaluate(() => window.house.change({ capacity: 7 }));
	await page.keyboard.press('Enter');
	const line = dialog(page).getByRole('group', { name: 'Capacity' });
	await expect(line.getByRole('alert')).toContainText('Arlo Ashdown changed it to 7');
	await expect(line).toBeFocused();
	await page.keyboard.press('Enter');
	await button(page, 'Use 7 for capacity').click();
	await expect(button(page, 'Bring back 2 values')).toBeEnabled();
	expect(await stored(page)).toMatchObject({ capacity: 7, priceFactor: 1.5 });
});

test('the keyboard stays at the line after a person has chosen a value', async ({ page }) => {
	await openStudio(page);
	await back(page).click();
	await expect(button(page, 'Bring back 3 values')).toBeFocused();
	const line = dialog(page).getByRole('group', { name: 'Capacity' });
	const box = line.getByRole('checkbox', { name: 'Capacity' });
	for (const [capacity, choice, tabs] of [
		[7, 'Keep 12 for capacity', 4],
		[8, 'Use 8 for capacity', 3]
	] as const) {
		await page.evaluate((capacity) => window.house.change({ capacity }), capacity);
		await button(page, /^Bring back/).press('Enter');
		await expect(line).toBeFocused();
		for (let tab = 0; tab < tabs; tab++) await page.keyboard.press('Tab');
		await expect(button(page, choice)).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(box).toBeFocused();
	}
	await expect(box).not.toBeChecked();
});

test('a second Enter after a refused list of parts saves nothing', async ({ page }) => {
	await openStudio(page);
	await page.evaluate(
		([more, fewer]) =>
			window.house
				.change({ kind: 'meeting', extras: more })
				.then(() => window.house.change({ kind: 'photo', priceFactor: 2, extras: fewer })),
		[
			partsChange(FIRST.extras, [LAMP, BACKDROP, RING, STAND]),
			partsChange([LAMP, BACKDROP, RING, STAND], [RING])
		] as const
	);
	await expect(back(page)).toHaveCount(3);
	await back(page).first().click();
	await dialog(page).getByRole('checkbox', { name: 'Kind' }).click();
	await button(page, 'Bring back 2 values').press('Enter');
	const extras = dialog(page).getByRole('group', { name: 'Extras' });
	await expect(extras).toContainText('A photo studio has at most 3 extras.');
	await expect(extras).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Bring back 1 value')).toBeEnabled();
	expect(await stored(page)).toMatchObject({ priceFactor: 2 });
});

test('a person lands on the page when somebody archives the record meanwhile', async ({ page }) => {
	await openStudio(page);
	await back(page).focus();
	await page.keyboard.press('Enter');
	await expect(button(page, 'Bring back 3 values')).toBeFocused();
	await page.evaluate(() => window.house.archive());
	await page.keyboard.press('Enter');
	await expect(dialog(page).getByRole('alert')).toContainText('was not saved');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toBeHidden();
	await expect(back(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 1, name: 'Amber Studio' })).toBeFocused();
});

test.describe('at 390 px', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a person leaves out a value with a tap on its line and brings back the others', async ({
		page
	}) => {
		await openStudio(page);
		await back(page).focus();
		await page.keyboard.press('Enter');
		const send = button(page, 'Bring back 3 values');
		await expect(send).toBeInViewport({ ratio: 1 });
		const kind = dialog(page).getByRole('group', { name: 'Kind' });
		await expect.poll(async () => (await dialog(page).boundingBox())?.x).toBe(0);
		await kind.getByText('Photo studio').tap();
		await kind.getByText('Photo studio').tap();
		await dialog(page).getByRole('group', { name: 'Price factor' }).getByText('1.5').tap();
		await expect(dialog(page).getByRole('status')).toHaveText('Price factor will stay 1.5.');
		const widths = await dialog(page).evaluate((element) => [
			element.scrollWidth,
			element.clientWidth
		]);
		expect(widths[0]).toBe(widths[1]);
		await button(page, 'Bring back 2 values').press('Enter');
		await expect(dialog(page)).toBeHidden();
		expect(await stored(page)).toMatchObject({ capacity: 12, priceFactor: 1.5, kind: 'meeting' });
	});
});

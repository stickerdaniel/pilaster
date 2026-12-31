import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';

const open = (page: Page, path: string) => openBoard(page, path, 'e2e/workshop.html');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('dialog').first();
const input = (page: Page, name: string) =>
	form(page)
		.locator('input')
		.and(page.getByLabel(new RegExp(`^${name}`)));
const kind = (page: Page) => form(page).getByRole('combobox', { name: /^Kind/ });
const pick = async (page: Page, name: string) => {
	await kind(page).click();
	await page.getByRole('option', { name, exact: true }).click();
	await expect(kind(page)).toHaveText(name);
};
const clear = async (page: Page) => {
	await kind(page).click();
	await page.getByRole('option', { name: 'None', exact: true }).click();
	await expect(kind(page)).toHaveText('Choose a kind');
};
const asked = (page: Page) => page.evaluate(() => window.workshop.asked());
const lastSent = (page: Page) => page.evaluate(async () => (await window.workshop.sent()).at(-1));
const toast = (page: Page) => page.locator('[data-slot=toast]:not([data-ending-style])');

test('a chosen kind fills in its longest time, with one question to the server', async ({
	page
}) => {
	await open(page, '/rentals/new');
	await input(page, 'Name').fill('Harbour');
	expect(await asked(page)).toEqual([]);
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await expect(input(page, 'Price')).toHaveValue('5');
	expect(await asked(page)).toEqual(['bike']);
	await button(page, 'Create rental').click();
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'bike', longest: 240, price: 5 });
	expect(await asked(page)).toEqual(['bike']);
});

test('another kind replaces the time that the first one brought, and leaves a typed one', async ({
	page
}) => {
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await input(page, 'Price').fill('7');
	await clear(page);
	await expect(input(page, 'Longest')).toHaveValue('240');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await expect(input(page, 'Price')).toHaveValue('7');
	await pick(page, 'Cart');
	await expect(input(page, 'Longest')).toHaveValue('');
	await expect(input(page, 'Price')).toHaveValue('7');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await pick(page, 'Ship');
	await expect(input(page, 'Longest')).toHaveValue('');
});

test('the answer for the first kind is dropped after a second choice', async ({ page }) => {
	await open(page, '/rentals/new');
	await page.evaluate(() => window.workshop.hold());
	await pick(page, 'Bike');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('');
	await input(page, 'Longest').evaluate((element) => {
		const seen: string[] = [];
		Object.assign(window, { seen });
		const look = () => {
			const { value } = element as HTMLInputElement;
			if (seen.at(-1) !== value) seen.push(value);
			requestAnimationFrame(look);
		};
		look();
	});
	await page.evaluate(() => window.workshop.answer());
	await expect(input(page, 'Longest')).toHaveValue('90');
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen))
		.toEqual(['', '90']);
});

test('a kind that decides about another field fills in both', async ({ page }) => {
	await open(page, '/rentals/new');
	await expect(input(page, 'Deposit')).toHaveCount(0);
	await pick(page, 'Boat');
	await expect(form(page).getByRole('combobox', { name: /^Paid/ })).toHaveText('Later');
	await expect(input(page, 'Deposit')).toHaveValue('20');
});

test('the end follows the start until somebody types an end', async ({ page }) => {
	await open(page, '/rentals/new');
	await input(page, 'Start').fill('2027-01-05T09:00');
	await expect(input(page, 'End')).toHaveValue('2027-01-05T10:00');
	await input(page, 'Start').fill('2027-01-05T11:00');
	await expect(input(page, 'End')).toHaveValue('2027-01-05T12:00');
	await input(page, 'End').fill('2027-01-05T18:00');
	await input(page, 'Start').fill('2027-01-05T13:00');
	await expect(input(page, 'End')).toHaveValue('2027-01-05T18:00');
});

test('a price that the kind brought and the hours give a total', async ({ page }) => {
	await open(page, '/rentals/new');
	await input(page, 'Hours').fill('3');
	await expect(input(page, 'Total')).toHaveValue('');
	await pick(page, 'Boat');
	await expect(input(page, 'Total')).toHaveValue('60');
	await input(page, 'Hours').fill('4');
	await expect(input(page, 'Total')).toHaveValue('80');
	await pick(page, 'Bike');
	await expect(input(page, 'Total')).toHaveValue('20');
});

test('a rental from the page of a kind starts with the values of this kind', async ({ page }) => {
	await open(page, '/kinds/boat');
	await button(page, 'New rental').click();
	await expect(kind(page)).toHaveText('Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await expect(input(page, 'Price')).toHaveValue('20');
	expect(new Set(await asked(page))).toEqual(new Set(['boat']));
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await button(page, 'New rental').click();
	await input(page, 'Name').fill('Lake');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await button(page, 'Create rental').click();
	await expect(toast(page)).toContainText('Lake created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'boat', longest: 90, price: 20 });
});

test('a save waits for the values of a kind, and goes on when the answer fails', async ({
	page
}) => {
	await open(page, '/rentals/new');
	await input(page, 'Name').fill('Harbour');
	await page.evaluate(() => window.workshop.hold());
	await pick(page, 'Bike');
	await button(page, 'Create rental').click();
	await expect(form(page)).toBeVisible();
	expect(await lastSent(page)).toBeUndefined();
	await page.evaluate(() => window.workshop.answer());
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'bike', longest: 240 });
	await page.evaluate(() => window.workshop.lose());
	await open(page, '/rentals/new');
	await page.evaluate(() => window.workshop.lose());
	await input(page, 'Name').fill('Lake');
	await pick(page, 'Boat');
	await button(page, 'Create rental').click();
	await expect(toast(page)).toContainText('Lake created');
	expect(await lastSent(page)).not.toMatchObject({ longest: 90 });
});

test('a time that comes into use gets its suggestion', async ({ page }) => {
	const limited = form(page).getByRole('checkbox', { name: 'Is limited' });
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await expect(input(page, 'Limit')).toHaveCount(0);
	await limited.click();
	await expect(input(page, 'Limit')).toHaveValue('240');
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await clear(page);
	await limited.click();
	await expect(input(page, 'Limit')).toHaveValue('');
	await open(page, '/rentals/tour/edit');
	await limited.click();
	await expect(input(page, 'Limit')).toHaveValue('240');
});

test('a stored time stays in "Edit" when the kind changes', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await pick(page, 'Boat');
	await expect(input(page, 'Price')).toHaveValue('20');
	await expect(input(page, 'Longest')).toHaveValue('60');
	await pick(page, 'Bike');
	await expect(input(page, 'Price')).toHaveValue('5');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('City tour saved');
	expect(await lastSent(page)).toEqual({
		id: 'tour',
		revision: 1,
		changes: { price: 5, paid: 'now' }
	});
});

test('a price that somebody else saves meanwhile takes the place of a suggestion', async ({
	page
}) => {
	await open(page, '/rentals/tour/edit');
	await pick(page, 'Boat');
	await input(page, 'Hours').fill('3');
	await expect(input(page, 'Total')).toHaveValue('60');
	await page.evaluate(() => window.workshop.changeRental({ price: 99, name: 'Night tour' }));
	await expect(input(page, 'Name')).toHaveValue('Night tour');
	await expect(input(page, 'Price')).toHaveValue('99');
	await expect(input(page, 'Hours')).toHaveValue('3');
	await expect(input(page, 'Total')).toHaveValue('297');
	await pick(page, 'Cart');
	await expect(form(page).getByRole('combobox', { name: /^Paid/ })).toHaveText('Now');
	await expect(input(page, 'Price')).toHaveValue('99');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('saved');
	expect(await lastSent(page)).toEqual({
		id: 'tour',
		revision: 1,
		changes: { kindId: 'cart', hours: 3, total: 297, paid: 'now' }
	});
});

test('a suggestion like the stored price stays one after somebody else saves', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await page.evaluate(() => window.workshop.changeRental({ price: 20 }));
	await expect(input(page, 'Price')).toHaveValue('20');
	await input(page, 'Price').fill('');
	await pick(page, 'Boat');
	await expect(input(page, 'Price')).toHaveValue('20');
	await page.evaluate(() => window.workshop.changeRental({ name: 'Night tour' }));
	await expect(input(page, 'Name')).toHaveValue('Night tour');
	await pick(page, 'Bike');
	await expect(input(page, 'Price')).toHaveValue('5');
});

test('a kind that somebody else saves meanwhile gives the suggestion', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await form(page).getByRole('checkbox', { name: 'Is limited' }).click();
	await expect(input(page, 'Limit')).toHaveValue('240');
	await page.evaluate(() => window.workshop.changeRental({ kindId: 'boat' }));
	await expect(kind(page)).toHaveText('Boat');
	await expect(input(page, 'Limit')).toHaveValue('90');
	await expect(input(page, 'Longest')).toHaveValue('60');
	await expect(input(page, 'Price')).toHaveValue('');
});

test('no kind leaves a value as it is, and brings none back', async ({ page }) => {
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await input(page, 'Price').fill('');
	await clear(page);
	await expect(input(page, 'Longest')).toHaveValue('90');
	await input(page, 'Hours').fill('2');
	await expect(input(page, 'Price')).toHaveValue('');
	await expect(input(page, 'Total')).toHaveValue('');
});

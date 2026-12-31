import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';
import type {} from './events.ts';

const PAGE = 'e2e/events.html';
const FREE_AGAIN = 'Was For sale. Saving will empty Price and Seats.';
const [RECEPTION, TRAINEE] = ['10', '11'];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('spinbutton', { name });
const tickets = (page: Page) => page.getByRole('combobox', { name: 'Tickets' });
const stored = (page: Page, id: string) => page.evaluate((id) => window.events.stored(id), id);
const choose = async (page: Page, name: string) => {
	await tickets(page).press('Enter');
	await page.getByRole('option', { name, exact: true }).click();
	await expect(page.getByRole('option')).toHaveCount(0);
};
const edit = async (page: Page, id: string, person?: string, list = 'events') => {
	await openBoard(page, `/${list}/${id}/edit`, PAGE, person);
	await expect(tickets(page)).toBeVisible();
};

test('a price appears with "For sale", is needed there, and leaves with "Free"', async ({
	page
}) => {
	await edit(page, 'garden');
	await expect(field(page, 'Price')).toHaveCount(0);
	await choose(page, 'For sale');
	await expect(field(page, 'Price')).toBeVisible();
	await expect(page.getByText('Price and Seats can be filled in now.')).toHaveRole('status');
	await expect(page.locator('label', { hasText: 'Price' })).not.toContainText('optional');
	await expect(page.locator('label', { hasText: 'Seats' })).toContainText('optional');
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText(['Enter a price.']);
	await choose(page, 'Free');
	await expect(field(page, 'Price')).toHaveCount(0);
	await expect(page.getByText('Enter a price.')).toHaveCount(0);
	await choose(page, 'For sale');
	await field(page, 'Price').fill('9');
	await button(page, 'Save').click();
	await expect(page.getByText('Garden day saved')).toBeVisible();
	expect(await stored(page, 'garden')).toMatchObject({ tickets: 'sold', price: 9, seats: null });
});

test('a new event without a choice yet shows no price, and is created without one', async ({
	page
}) => {
	await openBoard(page, '/events/new', PAGE);
	await expect(tickets(page)).toBeVisible();
	await expect(field(page, 'Price')).toHaveCount(0);
	await page.getByRole('textbox', { name: 'Name' }).fill('Open day');
	await page.getByLabel('Day', { exact: true }).fill('2027-05-01');
	await choose(page, 'For sale');
	await field(page, 'Price').fill('9');
	await choose(page, 'Free');
	await button(page, 'Create event').click();
	await expect(page.getByText('Open day created')).toBeVisible();
	await page.getByRole('link', { name: 'Open day' }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'Open day' })).toBeVisible();
	const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
	expect(await stored(page, id)).toMatchObject({ tickets: 'free', price: null, seats: null });
});

test('a price that a person typed returns after a detour over "Free"', async ({ page }) => {
	await edit(page, 'garden');
	await choose(page, 'For sale');
	await field(page, 'Price').fill('15');
	await choose(page, 'Free');
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	await choose(page, 'For sale');
	await expect(field(page, 'Price')).toHaveValue('15');
});

test('the form says before a save which values it empties', async ({ page }) => {
	await edit(page, 'lanterns');
	await choose(page, 'Free');
	await expect(tickets(page)).toHaveAccessibleDescription(FREE_AGAIN);
	await expect(page.getByText('1 unsaved change')).toBeVisible();
	await button(page, 'Save').click();
	await expect(page.getByText('Lantern evening saved')).toBeVisible();
	expect(await stored(page, 'lanterns')).toMatchObject({ price: null, seats: null });
});

test('a person who may not change the price is told before the save that it would go', async ({
	page
}) => {
	await edit(page, 'lanterns', TRAINEE);
	await choose(page, 'Free');
	const reason = 'This would empty Price, and you may not change it.';
	await expect(page.getByRole('alert')).toHaveText([reason]);
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText([reason]);
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', price: 12 });
	await choose(page, 'For sale');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const [width, list, id] of [
	[1440, 'events', 'garden'],
	[390, 'events', 'garden'],
	[390, 'fairs', 'spring']
] as const)
	test(`the focus stays at the choice while fields come and go in ${list} at ${width} px`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 844 });
		await edit(page, id, undefined, list);
		await tickets(page).focus();
		for (const [key, count] of [
			['ArrowDown', 1],
			['ArrowUp', 0]
		] as const) {
			await page.keyboard.press('Enter');
			await expect(page.getByRole('option')).toHaveCount(2);
			await page.keyboard.press(key);
			await page.keyboard.press('Enter');
			await expect(field(page, 'Price')).toHaveCount(count);
			await expect(tickets(page)).toBeFocused();
		}
	});

test('a section says why it is empty, and one without a text is absent', async ({ page }) => {
	await edit(page, 'spring', undefined, 'fairs');
	const heading = (name: string) => page.getByRole('heading', { level: 2, name });
	const said = page.getByRole('region', { name: 'Sale' }).getByRole('status');
	await expect(heading('Sale')).toBeVisible();
	await expect(said).toHaveText('The fair is free.');
	await expect(heading('Stands')).toHaveCount(0);
	await choose(page, 'For sale');
	await expect(said).toHaveCount(0);
	await expect(field(page, 'Price')).toBeVisible();
	await page.getByRole('checkbox', { name: 'Stands' }).press('Space');
	await expect(heading('Stands')).toBeVisible();
	await expect(field(page, 'Fee')).toBeVisible();
});

test('a refusal at a field that the form left out shows the field', async ({ page }) => {
	await openBoard(page, '/events/garden', PAGE);
	await button(page, 'Offer').click();
	const form = page.getByRole('dialog');
	await expect(form.getByRole('textbox', { name: 'Contact' })).toBeVisible();
	await expect(field(page, 'Price')).toHaveCount(0);
	await button(page, 'Offer event').click();
	await expect(form.getByRole('alert')).toHaveText(['Enter a price.']);
	await field(page, 'Price').fill('7');
	await button(page, 'Offer event').click();
	await expect(form).toHaveCount(0);
	expect(await stored(page, 'garden')).toMatchObject({ tickets: 'sold', price: 7 });
});

test('the form names the seats that somebody else filled in, before it empties them', async ({
	page
}) => {
	await edit(page, 'lanterns');
	await choose(page, 'Free');
	await page.evaluate(() => window.events.change('lanterns', { seats: 90 }, 'reception'));
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText([
		'Bea Birch changed Seats to 90. Saving will empty Price and Seats.'
	]);
	await expect(tickets(page)).toHaveText('Free');
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', seats: 90 });
	await button(page, 'Save').click();
	await expect(page.getByText('Lantern evening saved')).toBeVisible();
	expect(await stored(page, 'lanterns')).toMatchObject({ price: null, seats: null });
});

test('a price that somebody typed stays in sight when somebody else frees the event', async ({
	page
}) => {
	await edit(page, 'lanterns');
	await field(page, 'Price').fill('15');
	await page.evaluate(() =>
		window.events.change('lanterns', { tickets: 'free', price: null, seats: null }, 'office')
	);
	await expect(tickets(page)).toHaveText('Free');
	await expect(field(page, 'Price')).toHaveValue('15');
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText([
		'Leave this empty. It is only used while Tickets is For sale.'
	]);
	await choose(page, 'For sale');
	await button(page, 'Save').click();
	await expect(page.getByRole('alert').first()).toContainText('Arlo Ashdown');
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'free', price: null });
	await button(page, 'Save').click();
	await expect(page.getByText('Lantern evening saved')).toBeVisible();
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', price: 15 });
});

test('a price that a rule closes while the event is free opens with "For sale", and "Undo" brings it back', async ({
	page
}) => {
	await edit(page, 'garden', RECEPTION);
	await choose(page, 'For sale');
	await field(page, 'Price').fill('8');
	await button(page, 'Save').click();
	await expect(page.getByText('Garden day saved')).toBeVisible();
	expect(await stored(page, 'garden')).toMatchObject({ tickets: 'sold', price: 8 });
	await button(page, 'Undo').click();
	await expect.poll(() => stored(page, 'garden')).toMatchObject({ tickets: 'free', price: null });
});

test('the page shows a price from before the word, and hides an empty one', async ({ page }) => {
	const title = (name: string) => page.locator('dt', { hasText: name });
	await openBoard(page, '/events/market', PAGE);
	await expect(title('Price')).toBeVisible();
	await expect(title('Seats')).toHaveCount(0);
	await openBoard(page, '/events/garden', PAGE);
	await expect(title('Tickets')).toBeVisible();
	await expect(title('Price')).toHaveCount(0);
	await page.evaluate(() =>
		window.events.change('garden', { tickets: 'sold', price: 9 }, 'reception')
	);
	await expect(title('Price')).toBeVisible();
	await expect(title('Seats')).toBeVisible();
});

test('a section of the page says why it is empty, and one without a text is absent', async ({
	page
}) => {
	await openBoard(page, '/fairs/spring', PAGE);
	await expect(page.getByText('The fair is free.')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Stands' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Show the values of/ })).toHaveCount(0);
});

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
	await expect(field(page, 'Price')).toBeFocused();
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
	await expect(tickets(page)).toBeFocused();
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
	await expect(said).toHaveText('');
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
	await expect(field(page, 'Price')).toBeFocused();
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

const cell = (page: Page, id: string, name: string) =>
	page.locator(`[data-row="${id}"][data-cell="${name}"]`);
const freeInCell = async (page: Page, id: string) => {
	await cell(page, id, 'tickets').focus();
	await page.keyboard.press('Enter');
	await page.getByRole('option', { name: 'Free', exact: true }).click();
};
const openList = async (page: Page, person?: string) => {
	await openBoard(page, '/events', PAGE, person);
	await expect(cell(page, 'lanterns', 'tickets')).toBeVisible();
};

test('"Free" in a cell empties the price, says so, and "Undo" brings both back', async ({
	page
}) => {
	await openList(page);
	await freeInCell(page, 'lanterns');
	const said = 'Tickets of Lantern evening saved. Price and Seats are empty now.';
	await expect(page.getByRole('status').filter({ hasText: 'saved' }).first()).toContainText(said);
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'free', price: null });
	await expect(cell(page, 'lanterns', 'price')).not.toContainText('12');
	await expect(cell(page, 'lanterns', 'seats')).not.toContainText('80');
	await page.keyboard.press('Escape');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(cell(page, 'lanterns', 'price')).toContainText('12');
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', price: 12, seats: 80 });
});

test('"Free" in a cell stays unsaved when somebody filled in the seats meanwhile', async ({
	page
}) => {
	await openList(page);
	await cell(page, 'lanterns', 'tickets').focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('option')).toHaveCount(2);
	await page.evaluate(() => window.events.change('lanterns', { seats: 90 }, 'reception'));
	await page.getByRole('option', { name: 'Free', exact: true }).click();
	await expect(page.getByText('Bea Birch changed Seats to 90.').first()).toBeVisible();
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', seats: 90 });
	await expect(button(page, 'Open form')).toBeVisible();
});

test('"Free" that waits for another cell of the row stays unsaved over new seats', async ({
	page
}) => {
	await openList(page);
	await page.evaluate(() => window.events.holdSaves());
	await cell(page, 'lanterns', 'price').focus();
	await page.keyboard.press('Enter');
	await expect(cell(page, 'lanterns', 'price').locator('input')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('14');
	await page.keyboard.press('Enter');
	await expect(cell(page, 'market', 'price').locator('input')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(cell(page, 'market', 'price')).toBeFocused();
	await freeInCell(page, 'lanterns');
	await expect(cell(page, 'lanterns', 'tickets')).toContainText('Free');
	await page.evaluate(() => window.events.change('lanterns', { seats: 90 }, 'reception'));
	await page.evaluate(() => window.events.releaseSaves());
	await expect(page.getByText('Bea Birch changed Seats to 90.').first()).toBeVisible();
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', price: 14, seats: 90 });
});

test('"Free" in a cell is refused before the save for a person who may not change the price', async ({
	page
}) => {
	await openList(page, TRAINEE);
	await freeInCell(page, 'lanterns');
	await expect(
		page.getByText('This would empty Price, and you may not change it.').first()
	).toBeVisible();
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', price: 12 });
});

const UNUSED = 'Only used while Tickets is For sale.';

test('a cell of a field out of use says when it is used, and the keyboard goes on', async ({
	page
}) => {
	await openList(page);
	await cell(page, 'garden', 'price').focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-cell-note]')).toBeFocused();
	await expect(page.getByText(UNUSED).last()).toBeVisible();
	const note = page.getByRole('group', { name: 'Not in use' });
	await expect.poll(async () => (await note.boundingBox())?.width).toBeGreaterThan(200);
	await expect(cell(page, 'garden', 'price').locator('input')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(cell(page, 'garden', 'price')).toBeFocused();
	await expect(page.getByText(UNUSED)).toHaveCount(0);
});

test('the drawer on a phone says when a field out of use is used', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openList(page);
	const price = cell(page, 'garden', 'price');
	await price.dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
	await expect(page.getByRole('dialog')).toContainText(UNUSED);
	await price.dispatchEvent('pointerup', { pointerType: 'touch', bubbles: true });
	await expect(page.getByRole('dialog').getByRole('spinbutton')).toHaveCount(0);
});

const back = (page: Page) => page.getByRole('button', { name: /^Go back to this/ });
const earlier = async (page: Page) => {
	await openBoard(page, '/events/lanterns', PAGE);
	await expect(page.getByRole('heading', { level: 1, name: 'Lantern evening' })).toBeVisible();
	await page.evaluate(() => window.events.change('lanterns', { tickets: 'free' }, 'office'));
	await back(page).first().click();
	const dialog = page.getByRole('dialog', { name: /^Go back to / });
	await expect(dialog.getByRole('checkbox', { name: 'Price' })).toBeChecked();
	return dialog;
};

test('an old price stays out of "Go back to this" while the tickets stay free', async ({
	page
}) => {
	const dialog = await earlier(page);
	const box = (name: string) => dialog.getByRole('checkbox', { name });
	await box('Tickets').press('Space');
	await expect(box('Price')).not.toBeChecked();
	await expect(box('Price')).toHaveAttribute('aria-readonly', 'true');
	await expect(dialog.getByText(UNUSED)).toHaveCount(2);
	await box('Tickets').press('Space');
	await expect(box('Price')).toBeChecked();
	await dialog.getByRole('button', { name: 'Bring back 3 values' }).click();
	await expect(dialog).toHaveCount(0);
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'sold', price: 12, seats: 80 });
});

test('"Go back to this" asks for the price that the tickets need', async ({ page }) => {
	const dialog = await earlier(page);
	await dialog.getByRole('checkbox', { name: 'Price' }).press('Space');
	await dialog.getByRole('button', { name: 'Bring back 2 values' }).click();
	await expect(dialog.getByRole('alert')).toHaveText('Enter a price.');
	expect(await stored(page, 'lanterns')).toMatchObject({ tickets: 'free', price: null });
});

test('a copy of a free event brings no price', async ({ page }) => {
	await openBoard(page, '/events/market', PAGE);
	await button(page, 'Duplicate').click();
	await expect(tickets(page)).toHaveText('Free');
	await expect(field(page, 'Price')).toHaveCount(0);
	await choose(page, 'For sale');
	await expect(field(page, 'Price')).toHaveValue('');
});

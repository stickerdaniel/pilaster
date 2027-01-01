import { expect, type Page } from '@playwright/test';
import { open, set, tabTo, test, three } from './demo.ts';
import { button, expectPins, field, FIRST, openHouse } from './house-menu.ts';

const LONG_NAME = 'Maximiliane Alexandra Elisabeth von Hohenstein-Lichtenberg zu Waldenburg';
const TIP = '**/assets/tip-*.js';

const rows = (page: Page) => page.locator('tbody tr');
const tip = (page: Page) => page.locator('[data-slot=tooltip-content]');
const toggle = (page: Page) => page.getByRole('button', { name: 'Toggle sidebar' });
const inMenu = (page: Page, name: string) =>
	page.locator('#sidebar').getByRole('link', { name, exact: true });

const holdTip = async (page: Page) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const asked = page.waitForRequest(TIP);
	await page.route(TIP, async (route) => {
		await promise;
		await route.continue();
	});
	return { asked, release: resolve };
};

const longerThanDelay = (page: Page) =>
	page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));

const fold = async (page: Page) => {
	await toggle(page).click();
	await expect.poll(async () => (await page.locator('#sidebar').boundingBox())?.width).toBe(48);
};

test('a cut text that a person points at before the code of its tip shows in full once it is there', async ({
	page,
	start
}) => {
	const persons = set.persons.map((person) =>
		person.id === three.bookings[0]?.personId ? { ...person, name: LONG_NAME } : person
	);
	const { asked, release } = await holdTip(page);
	await open(page, await start({ ...three, persons }));
	const cut = rows(page).nth(0).getByText(LONG_NAME, { exact: true });
	await expect(cut).toHaveAttribute('tabindex', '0');
	await cut.hover();
	await asked;
	await expect(tip(page)).toHaveCount(0);
	release();
	await expect(tip(page)).toHaveText(LONG_NAME);
});

test('a link of the folded menu keeps the focus while its name arrives', async ({ page, few }) => {
	const { asked, release } = await holdTip(page);
	await open(page, few);
	await fold(page);
	const rooms = inMenu(page, 'Rooms');
	await tabTo(rooms);
	await asked;
	await expect(tip(page)).toHaveCount(0);
	release();
	await expect(tip(page)).toHaveText('Rooms');
	await expect(rooms).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(tip(page)).toHaveCount(0);
	await expect(rooms).toBeFocused();
});

test('the name beside the folded menu follows the mouse, stays under it and goes with a click', async ({
	page,
	few
}) => {
	await open(page, few);
	await fold(page);
	await inMenu(page, 'Rooms').hover();
	await expect(tip(page)).toHaveText(['Rooms']);
	await tip(page).hover();
	await expect(tip(page)).toHaveText(['Rooms']);
	await inMenu(page, 'Repairs').hover();
	await expect(tip(page)).toHaveText(['Repairs']);
	await page.mouse.move(700, 400);
	await expect(tip(page)).toHaveCount(0);
	await inMenu(page, 'Repairs').hover();
	await expect(tip(page)).toHaveText(['Repairs']);
	await inMenu(page, 'Repairs').click();
	await expect(page).toHaveURL(/\/repairs/);
	await expect(tip(page)).toHaveCount(0);
});

test('a name that a person closes with Escape stays closed while the mouse or the focus is on its link', async ({
	page,
	few
}) => {
	await open(page, few);
	await fold(page);
	const rooms = inMenu(page, 'Rooms');
	await rooms.hover();
	await expect(tip(page)).toHaveText(['Rooms']);
	await page.keyboard.press('Escape');
	await expect(tip(page)).toHaveCount(0);
	await rooms.hover({ position: { x: 3, y: 16 } });
	await rooms.hover();
	await longerThanDelay(page);
	await expect(tip(page)).toHaveCount(0);

	await page.mouse.move(700, 400);
	await tabTo(rooms);
	await expect(tip(page)).toHaveText(['Rooms']);
	await page.keyboard.press('Escape');
	await expect(tip(page)).toHaveCount(0);
	await inMenu(page, 'Repairs').hover();
	await expect(tip(page)).toHaveText(['Repairs']);
	await page.mouse.move(700, 400);
	await longerThanDelay(page);
	await expect(tip(page)).toHaveCount(0);
	await expect(rooms).toBeFocused();
});

test('the name of a link goes when a second tab takes the link out from under the mouse', async ({
	page,
	context
}) => {
	await openHouse(page);
	await expectPins(page, FIRST);
	await fold(page);
	const other = await context.newPage();
	await openHouse(other);
	await expectPins(other, FIRST);
	await button(other, 'All resources').click();
	const takeOut = async (name: string) => {
		await field(other).fill(name);
		await button(other, `Pin ${name}`).click();
		await expect(inMenu(page, name)).toHaveCount(0);
	};
	await inMenu(page, 'Parcels').hover();
	await expect(tip(page)).toHaveText(['Parcels']);
	await takeOut('Parcels');
	await expect(tip(page)).toHaveCount(0);
	await inMenu(page, 'People').hover();
	await expect(tip(page)).toHaveText(['People']);
	await tip(page).hover();
	await takeOut('People');
	await expect(tip(page)).toHaveCount(0);
});

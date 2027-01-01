import { expect, type Locator, type Page } from '@playwright/test';
import { open, openBoard, set, test } from './demo.ts';

test.use({ viewport: { width: 390, height: 844 } });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const drawer = (page: Page) => page.locator('[data-slot=drawer-content]');
const openDrawer = (page: Page, title: string) =>
	button(page, `Change "${title}" row by row`).click();
const placeOf = async (part: Locator) => {
	const box = await part.boundingBox();
	if (!box) throw new Error(`${part} is not drawn`);
	return { top: box.y, bottom: box.y + box.height };
};
const standsAbove = async (page: Page, field: Locator) => {
	const list = page.locator(
		'[data-slot=combobox-content]:visible, [data-slot=select-content]:visible'
	);
	await expect(list).toHaveCount(1);
	await expect
		.poll(async () => (await placeOf(list)).bottom - (await placeOf(field)).top)
		.toBeLessThanOrEqual(0);
};

test('a person who types in a cell on a phone saves the own text while an offer is open', async ({
	page
}) => {
	await openBoard(page, '/guests', 'e2e/lodge.html');
	await openDrawer(page, 'City');
	const city = drawer(page).getByRole('combobox', { name: 'City', exact: true });
	await city.fill('ober');
	await expect(page.getByRole('option')).toHaveText(['Oberberg']);
	await standsAbove(page, city);
	await button(page, 'Save and next').click();
	await expect.poll(() => page.evaluate(() => window.lodge.cityOf('ada'))).toBe('ober');
	await expect(drawer(page)).toContainText('Bela');
});

test('the only record that a cell offers on a phone leaves "Save and next" free', async ({
	page
}) => {
	await openBoard(page, '/courses', 'e2e/campus.html');
	await expect(button(page, 'Change "Room" row by row')).toBeVisible();
	await page.evaluate(() => window.closeRoom('aula'));
	await openDrawer(page, 'Room');
	const room = drawer(page).getByRole('combobox', { name: 'Room', exact: true });
	await room.click();
	await page.getByRole('option', { name: 'None', exact: true }).click();
	await button(page, 'Close').click();
	await expect(drawer(page)).toHaveCount(0);
	await expect(page.locator('[data-cell=roomId]')).toHaveText('-');
	await openDrawer(page, 'Room');
	await room.click();
	await expect(page.getByRole('option')).toHaveText(['Lab']);
	await standsAbove(page, room);
	await button(page, 'Save and next').click();
	await expect(page.getByRole('option')).toHaveCount(0);
});

test('the words of a choice leave the lines below it in the drawer free', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start({ ...set, bookings: [] }), { path: '/rooms' });
	await settled();
	await openDrawer(page, 'Capacity');
	await drawer(page).getByLabel('Capacity', { exact: true }).fill('200000');
	await button(page, 'Next room').click();
	await button(page, 'Close').click();
	await expect(drawer(page)).toHaveCount(0);
	await openDrawer(page, 'Type');
	await expect(drawer(page)).toContainText('"Capacity" is not saved.');
	const type = drawer(page).getByRole('combobox', { name: 'Type', exact: true });
	await type.click();
	await expect(page.getByRole('option')).toHaveCount(4);
	await standsAbove(page, type);
});

import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';
import type {} from './school.ts';

const PAGE = 'e2e/school.html';
const LESSON = { kind: 'lesson', place: 'house' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const input = (page: Page, name: string) => page.getByRole('combobox', { name });
const stored = (page: Page, id: string) => page.evaluate((id) => window.school.stored(id), id);
const choose = async (page: Page, name: string, option: string) => {
	await input(page, name).press('Enter');
	await page.getByRole('option', { name: option, exact: true }).click();
	await expect(page.getByRole('option')).toHaveCount(0);
};
const edit = async (page: Page, id: string) => {
	await openBoard(page, `/outings/${id}/edit`, PAGE);
	await expect(input(page, 'Kind')).toBeVisible();
};
const cell = (page: Page, id: string, name: string) =>
	page.locator(`[data-row="${id}"][data-cell="${name}"]`);

test('a lesson that a cell turns into a trip starts in the house, though a trip needs a place', async ({
	page
}) => {
	await openBoard(page, '/outings', 'e2e/school.html');
	const row = page.getByRole('row', { name: /Maths/ });
	const kind = row.locator('[data-cell="kind"]');
	await expect(kind).toHaveText('A lesson');
	await kind.focus();
	await page.keyboard.press('Enter');
	await page.getByRole('option', { name: 'A trip' }).click();
	await expect(page.getByText('Kind of Maths saved', { exact: true })).toBeVisible();
	await expect(kind).toHaveText('A trip');
	await row.getByRole('link', { name: 'Maths' }).click();
	await expect(page.getByRole('main')).toContainText('In the house');
});

test('the form of a trip that becomes a lesson names the place that the save sets', async ({
	page
}) => {
	await edit(page, 'swim');
	await expect(input(page, 'Place')).toHaveText('At the lake');
	await choose(page, 'Kind', 'A lesson');
	await expect(input(page, 'Place')).toHaveCount(0);
	await expect(input(page, 'Kind')).toHaveAccessibleDescription(
		'Was A trip. Saving will set Place to In the house.'
	);
	await choose(page, 'Kind', 'A trip');
	await expect(input(page, 'Place')).toHaveText('At the lake');
	await choose(page, 'Kind', 'A lesson');
	await button(page, 'Save').click();
	await expect(page.getByText('Swimming saved')).toBeVisible();
	await expect(page.getByRole('main')).toContainText('In the house');
	expect(await stored(page, 'swim')).toMatchObject(LESSON);
});

test('the form of a lesson that becomes a trip starts with its fixed place', async ({ page }) => {
	await edit(page, 'maths');
	await expect(input(page, 'Place')).toHaveCount(0);
	await choose(page, 'Kind', 'A trip');
	await expect(input(page, 'Place')).toHaveText('In the house');
	await button(page, 'Save').click();
	await expect(page.getByText('Maths saved')).toBeVisible();
	expect(await stored(page, 'maths')).toMatchObject({ kind: 'trip', place: 'house' });
});

test('a new trip asks for its place, and a new lesson is created without one', async ({ page }) => {
	await openBoard(page, '/outings/new', PAGE);
	await page.getByRole('textbox', { name: 'Name' }).fill('Drawing');
	await expect(input(page, 'Place')).toHaveCount(0);
	await choose(page, 'Kind', 'A trip');
	await expect(page.locator('label', { hasText: 'Place' })).not.toContainText('optional');
	await button(page, 'Create outing').click();
	await expect(page.getByRole('alert')).toHaveText(['Choose a place.']);
	await expect(input(page, 'Place')).toBeFocused();
	await choose(page, 'Kind', 'A lesson');
	await expect(input(page, 'Place')).toHaveCount(0);
	await button(page, 'Create outing').click();
	await expect(page.getByText('Drawing created')).toBeVisible();
	await page.getByRole('link', { name: 'Drawing' }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'Drawing' })).toBeVisible();
	const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
	expect(await stored(page, id)).toMatchObject(LESSON);
});

test('a new trip is asked for its place without needed, and keeps a box that stays unticked', async ({
	page
}) => {
	await openBoard(page, '/errands/new', PAGE);
	await page.getByRole('textbox', { name: 'Name' }).fill('Bread');
	const box = page.getByRole('checkbox', { name: 'Covered' });
	await choose(page, 'Kind', 'A lesson');
	await expect(box).toHaveCount(0);
	await choose(page, 'Kind', 'A trip');
	await expect(box).not.toBeChecked();
	await expect(page.locator('label', { hasText: 'Place' })).not.toContainText('optional');
	await button(page, 'Create errand').click();
	await expect(page.getByRole('alert')).toHaveText(['Choose a place.']);
	await expect(input(page, 'Place')).toBeFocused();
	await choose(page, 'Place', 'At the lake');
	await button(page, 'Create errand').click();
	await expect(page.getByText('Bread created')).toBeVisible();
	await page.getByRole('link', { name: 'Bread' }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: 'Bread' })).toBeVisible();
	const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
	expect(await stored(page, id)).toMatchObject({ kind: 'trip', place: 'lake', covered: false });
});

test('an action that has to name a place sends the fixed one for a lesson', async ({ page }) => {
	await openBoard(page, '/outings/swim', PAGE);
	await button(page, 'Plan again').click();
	await choose(page, 'Kind', 'A lesson');
	await expect(input(page, 'Place')).toHaveCount(0);
	await button(page, 'Plan outing').click();
	await expect(page.getByText('Swimming planned')).toBeVisible();
	expect(await stored(page, 'swim')).toMatchObject(LESSON);
});

test('"A lesson" in a cell names the place that it set, and "Undo" brings the old one back', async ({
	page
}) => {
	await openBoard(page, '/outings', PAGE);
	await cell(page, 'swim', 'kind').focus();
	await page.keyboard.press('Enter');
	await page.getByRole('option', { name: 'A lesson' }).click();
	const said = 'Kind of Swimming saved. Place is set to In the house now.';
	await expect(page.getByRole('status').filter({ hasText: 'saved' }).first()).toContainText(said);
	await expect(cell(page, 'swim', 'place')).toContainText('In the house');
	await page.keyboard.press('Escape');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(cell(page, 'swim', 'place')).toContainText('At the lake');
	expect(await stored(page, 'swim')).toMatchObject({ kind: 'trip', place: 'lake' });
});

test('the cell of a fixed place says when it is used', async ({ page }) => {
	await openBoard(page, '/outings', PAGE);
	await cell(page, 'maths', 'place').focus();
	await page.keyboard.press('Enter');
	await expect(page.getByText('Only used while Kind is A trip.').last()).toBeVisible();
	await expect(page.getByRole('option')).toHaveCount(0);
});

test('"Go back to this" brings a lesson back with its fixed place', async ({ page }) => {
	await edit(page, 'maths');
	await choose(page, 'Kind', 'A trip');
	await choose(page, 'Place', 'At the lake');
	await button(page, 'Save').click();
	await expect(page.getByText('Maths saved')).toBeVisible();
	await page
		.getByRole('button', { name: /^Go back to this/ })
		.first()
		.click();
	const dialog = page.getByRole('dialog', { name: /^Go back to / });
	const place = dialog.getByRole('checkbox', { name: 'Place' });
	await expect(place).toBeChecked();
	await place.press('Space');
	await expect(place).toBeChecked();
	await dialog.getByRole('button', { name: 'Bring back 2 values' }).click();
	await expect(dialog).toHaveCount(0);
	expect(await stored(page, 'maths')).toMatchObject(LESSON);
});

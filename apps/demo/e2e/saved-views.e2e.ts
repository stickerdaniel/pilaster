import * as Effect from 'effect/Effect';
import { expect, type Page } from '@playwright/test';
import { dialogIn, firstFocus, open, standsStill, tabTo, test, type Demo } from './demo.ts';

const LIST = '/repairs?internal=false&sort=cost.desc';
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const nameOf = (page: Page) => page.locator('[data-slot=view-name]');
const filters = (page: Page) => page.getByRole('group', { name: 'Filters' });
const inMenu = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name, exact: true });
const keep = ({ clientOf }: Demo, view: object) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(clientOf('1'), (client) =>
				client.PilasterArrange({
					id: '1',
					changes: [
						{
							_tag: 'KeepView',
							view: {
								id: 'public',
								name: 'Public',
								resource: 'Repairs',
								search: '',
								filters: { internal: [false] },
								sort: null,
								...view
							}
						}
					]
				})
			)
		)
	);

test('the keyboard alone saves a view, renames it and removes it, and the focus stays beside it', async ({
	page,
	few
}) => {
	await open(page, few, { path: LIST });
	await tabTo(button(page, 'Save view'));
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Save view' });
	await expect(dialog.getByLabel('Name')).toBeFocused();
	await page.keyboard.type('Public');
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(nameOf(page)).toHaveText('Public');
	await expect(button(page, 'View "Public"')).toBeFocused();
	await expect(inMenu(page, 'Public')).toHaveAttribute('aria-current', 'page');

	await page.keyboard.press('Enter');
	await page.getByRole('menuitem', { name: 'Rename' }).press('Enter');
	const rename = page.getByRole('dialog', { name: 'Rename view' });
	await expect(rename.getByLabel('Name')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.type('For everybody');
	await page.keyboard.press('Enter');
	await expect(rename).toHaveCount(0);
	await expect(nameOf(page)).toHaveText('For everybody');
	await expect(button(page, 'View "For everybody"')).toBeFocused();

	await page.keyboard.press('Enter');
	await page.getByRole('menuitem', { name: 'Remove' }).press('Enter');
	await expect(nameOf(page)).toHaveCount(0);
	await expect(inMenu(page, 'For everybody')).toHaveCount(0);
	await expect(button(page, 'Save view')).toBeFocused();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(nameOf(page)).toHaveText('For everybody');
	await expect(inMenu(page, 'For everybody')).toBeVisible();
	await expect(button(page, 'View "For everybody"')).toBeFocused();
});

for (const [what, search] of [
	['a filter', 'internal=true&saved_view=public'],
	['an order', 'internal=false&sort=title.asc&saved_view=public'],
	['a filter that is gone', 'saved_view=public']
] as const)
	test(`a person who takes back ${what} with the keyboard stays beside the view`, async ({
		page,
		few
	}) => {
		await keep(few, {});
		await open(page, few, { path: `/repairs?${search}` });
		await expect(nameOf(page)).toHaveText('Public, changed');
		await button(page, 'Reset').press('Enter');
		await expect(nameOf(page)).toHaveText('Public');
		await expect(button(page, 'View "Public"')).toBeFocused();
	});

test('a name that is refused has the focus again', async ({ page, few }) => {
	await keep(few, { id: 'cheap', name: 'Cheap' });
	await open(page, few, { path: LIST });
	await button(page, 'Save view').click();
	const dialog = page.getByRole('dialog', { name: 'Save view' });
	const name = dialog.getByLabel('Name');
	for (const [text, mistake] of [
		['', 'Enter a name.'],
		['Cheap', 'Another view of this list has the name.']
	] as const) {
		await name.fill(text);
		await dialog.getByRole('button', { name: 'Save view' }).click();
		await expect(dialog.getByText(mistake)).toBeVisible();
		await expect(name).toBeFocused();
	}
});

test('a second press while the dialog closes leaves the focus beside the view', async ({
	page,
	few
}) => {
	await open(page, few, { path: LIST });
	await button(page, 'Save view').click();
	const dialog = page.getByRole('dialog', { name: 'Save view' });
	await dialog.getByLabel('Name').fill('Public');
	const save = dialog.getByRole('button', { name: 'Save view' });
	await dialog.evaluate((node) => {
		const submit = node.querySelector<HTMLElement>('button[type=submit]');
		const press = () => node.hasAttribute('data-closed') && submit?.click();
		new MutationObserver(press).observe(node, { attributeFilter: ['data-closed'] });
	});
	await save.click();
	await expect(dialog).toHaveCount(0);
	await expect(button(page, 'View "Public"')).toBeFocused();
});

test('a second tab shows a view that the first one saved, and one that it removed is gone there', async ({
	page,
	context,
	few
}) => {
	await open(page, few, { path: LIST });
	const other = await context.newPage();
	await open(other, few, { path: '/rooms' });
	await button(page, 'Save view').click();
	await page.getByLabel('Name', { exact: true }).fill('Public');
	await page.keyboard.press('Enter');
	await inMenu(other, 'Public').click();
	await expect(nameOf(other)).toHaveText('Public');
	await button(other, 'View "Public"').click();
	await other.getByRole('menuitem', { name: 'Remove' }).click();
	await expect(inMenu(page, 'Public')).toHaveCount(0);
	await expect(nameOf(page)).toHaveCount(0);
	await expect(button(page, 'Save view')).toBeVisible();
});

test('Enter opens a view that the search found', async ({ page, few }) => {
	await keep(few, { name: 'Without a tenant' });
	await open(page, few, { path: '/rooms' });
	await expect(inMenu(page, 'Without a tenant')).toBeVisible();
	await button(page, 'Search everything').click();
	await page.keyboard.type('tenant');
	await expect(page.getByRole('option', { name: /Without a tenant/ })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(nameOf(page)).toHaveText('Without a tenant');
	await expect(page).toHaveURL(/internal=false/);
});

test('the browser goes back from a changed view to the view, and the changed columns are gone', async ({
	page,
	few
}) => {
	await keep(few, {});
	await open(page, few, { path: '/rooms' });
	await inMenu(page, 'Public').click();
	await expect(nameOf(page)).toHaveText('Public');
	await button(page, 'Columns').click();
	await page.getByRole('checkbox', { name: 'Trades' }).click();
	await expect(nameOf(page)).toHaveText('Public, changed');
	await page.keyboard.press('Escape');
	await inMenu(page, 'Rooms').click();
	await expect(nameOf(page)).toHaveCount(0);
	await inMenu(page, 'Public').click();
	await expect(nameOf(page)).toHaveText('Public');
	await expect(page.getByRole('columnheader', { name: 'Trades' })).toBeVisible();
});

test('the line of the filters, the notice and the table keep to the page at 1440 px', async ({
	page,
	few
}) => {
	await keep(few, { filters: { internal: [false], gone: ['a'] } });
	await open(page, few, { path: '/repairs?internal=true&saved_view=public' });
	await expect(nameOf(page)).toHaveText('Public, changed');
	const [bar, save, view] = await Promise.all(
		[filters(page), button(page, 'Save'), button(page, 'View "Public"')].map((each) =>
			each.boundingBox()
		)
	);
	expect(save?.y).toBe(view?.y);
	expect(save?.x).toBeGreaterThan((bar?.x ?? 0) + (bar?.width ?? 0));
	await expect(page.getByText('This view had a filter that the list no longer has.')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a finger saves a view, changes it, saves it again and removes it', async ({
		page,
		few
	}) => {
		await open(page, few, { path: LIST });
		await button(page, 'Save view').tap();
		const sheet = page.getByRole('dialog', { name: 'Save view' });
		await firstFocus(page);
		await sheet.getByLabel('Name').fill('Public');
		await sheet.getByRole('button', { name: 'Save view' }).tap();
		await expect(sheet).toHaveCount(0);
		await expect(nameOf(page)).toHaveText('Public');
		await page.getByRole('searchbox').fill('a');
		await expect(nameOf(page)).toHaveText('Public, changed');
		await expect(button(page, 'View "Public"')).toHaveCount(0);
		await expect(button(page, 'Save as new')).toBeVisible();
		await button(page, 'Save').tap();
		await expect(nameOf(page)).toHaveText('Public');
		await button(page, 'View "Public"').tap();
		await standsStill(page);
		await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).tap();
		await expect(nameOf(page)).toHaveCount(0);
		await expect(page.getByRole('dialog', { name: 'View "Public"' })).toHaveCount(0);
		await button(page, 'Undo').tap();
		await expect(nameOf(page)).toHaveText('Public');
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
		).toBe(true);
	});

	test('a view of another device stands in the menu once the drawer opens', async ({
		page,
		few
	}) => {
		await open(page, few, { path: '/rooms' });
		await button(page, 'Open sidebar').tap();
		await expect(inMenu(page, 'Repairs')).toBeVisible();
		await expect(inMenu(page, 'Public')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(dialogIn(page)).toHaveCount(0);
		await keep(few, {});
		await button(page, 'Open sidebar').tap();
		await expect(inMenu(page, 'Public')).toBeVisible({ timeout: 10_000 });
		await inMenu(page, 'Public').tap();
		await expect(nameOf(page)).toHaveText('Public');
	});
});

import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, quotedSet, set, tabTo, test } from './demo.ts';

const few = { ...quotedSet, bookings: set.bookings.slice(0, 8) };
const ARCHIVED = '/repairs?archived=true';
const [target] = set.repairs.filter(({ archived }) => archived) as [(typeof set.repairs)[number]];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const dialog = (page: Page) => page.getByRole('dialog');
const titles = (page: Page) => page.locator('tbody tr').getByRole('link');

for (const width of [1440, 390]) {
	test(`the keyboard restores a repair on its page at ${width} px`, async ({ page, start }) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: `/repairs/${target.id}` });
		await tabTo(button(page, 'Restore'));
		await page.keyboard.press('Enter');
		await expect(page.getByText(`${target.title} is restored`)).toBeVisible();
		await expect(button(page, 'Restore')).toHaveCount(0);
		await expect(dialog(page)).toHaveCount(0);
		await expect(heading(page)).toBeFocused();
	});

	test(`the keyboard restores a repair from its row at ${width} px, and the next row has the focus`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: ARCHIVED });
		await expect(titles(page).filter({ hasText: target.title })).toHaveCount(1);
		const [, title = '', next = ''] = await titles(page).allTextContents();
		await tabTo(button(page, `Actions for ${title}`));
		await page.keyboard.press('Enter');
		await expect(page.getByRole('menuitem', { name: 'Restore' })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(titles(page).filter({ hasText: title })).toHaveCount(0);
		await expect(dialog(page)).toHaveCount(0);
		await expect(titles(page).filter({ hasText: next })).toBeFocused();
	});
}

test('the focus returns to Restore from the dialog that says why a repair stays archived', async ({
	page,
	start
}) => {
	const demo = await start(few);
	const [id = ''] = target.partIds;
	await Effect.runPromise(demo.client.ArchivePart({ id }));
	await open(page, demo, { path: `/repairs/${target.id}` });
	await tabTo(button(page, 'Restore'));
	await page.keyboard.press('Enter');
	await expect(dialog(page).getByRole('alert')).toContainText('Restore that one first.');
	await expect(dialog(page).locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(button(page, 'Restore')).toBeFocused();
});

test('the focus stands on the heading once the keyboard has restored a whole selection', async ({
	page,
	start
}) => {
	const repairs = few.repairs.map((repair) => ({ ...repair, partIds: [] }));
	await open(page, await start({ ...few, repairs }), { path: ARCHIVED });
	const box = page.getByRole('checkbox', { name: 'Select all rows' });
	const count = repairs.filter(({ archived }) => archived).length;
	await expect(titles(page)).toHaveCount(count);
	await tabTo(box);
	await page.keyboard.press('Space');
	await tabTo(button(page, `Actions for ${count} selected repairs`));
	await page.keyboard.press('Enter');
	await expect(page.getByRole('menuitem', { name: `Restore ${count} repairs` })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(titles(page)).toHaveCount(0);
	await expect(heading(page)).toBeFocused();
});

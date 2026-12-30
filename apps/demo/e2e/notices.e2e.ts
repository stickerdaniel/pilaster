import { expect, type Page } from '@playwright/test';
import { tabTo, test } from './demo.ts';
import { button, openHouse } from './house-menu.ts';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const NOTICES = [
	{ text: 'The lift is out of order until Tuesday.', opens: { resourceName: 'Repairs', id: '1' } },
	{ text: 'All door codes change on Jan 1.', opens: { page: 'FloorPlan' } },
	{ text: 'The kitchen is closed today.' }
];
const manyOf = (count: number) =>
	Array.from({ length: count }, (_, index) => ({ text: `Notice ${index}` }));

const openWith = async (page: Page, notices: readonly object[] = NOTICES) => {
	const list = notices.map((notice, index) => ({
		key: `${index}`,
		at: Date.now() - (index + 1) * 60_000,
		...notice
	}));
	await page.addInitScript(
		(list) => localStorage.setItem('house-notices', list),
		JSON.stringify(list)
	);
	await openHouse(page);
};
const bell = (page: Page, unread: number) =>
	button(page, unread === 0 ? 'Notices' : `Notices, ${unread} unread`);
const panel = (page: Page) => page.getByRole('dialog', { name: /^Notices/ });
const heading = (page: Page) => panel(page).getByRole('heading', { name: /^Notices/ });
const row = (page: Page, text: string) =>
	panel(page).getByRole('listitem').filter({ hasText: text });
const cross = (page: Page, text: string) => row(page, text).getByRole('button', { name: 'Remove' });

test('the keyboard opens the panel, removes notices one after the other, and closes it', async ({
	page
}) => {
	await openWith(page);
	await tabTo(bell(page, 3));
	await page.keyboard.press('Enter');
	await expect(row(page, 'The lift')).toBeVisible();
	await expect(heading(page)).toBeFocused();
	await tabTo(cross(page, 'The lift'));
	await page.keyboard.press('Enter');
	await expect(cross(page, 'All door codes')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(cross(page, 'The kitchen')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(heading(page)).toBeFocused();
	await expect(panel(page).getByText('You have no notices.')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel(page)).toHaveCount(0);
	await expect(bell(page, 0)).toBeFocused();
});

test('a second press on the bell and a press beside the panel close it', async ({ page }) => {
	await openWith(page);
	await bell(page, 3).click();
	await expect(row(page, 'The lift')).toBeVisible();
	await bell(page, 3).click();
	await expect(panel(page)).toHaveCount(0);
	await bell(page, 3).click();
	await expect(row(page, 'The lift')).toBeVisible();
	await page.mouse.click(1000, 600);
	await expect(panel(page)).toHaveCount(0);
});

test.describe('on a tablet', () => {
	test.use({ hasTouch: true });

	test('a second tap on the bell closes the panel', async ({ page }) => {
		await openWith(page);
		await bell(page, 3).tap();
		await expect(row(page, 'The lift')).toBeVisible();
		await bell(page, 3).tap();
		await expect(panel(page)).toHaveCount(0);
	});
});

test('a press on the text of a notice opens what it is about and marks it as read', async ({
	page
}) => {
	await openWith(page);
	await bell(page, 3).click();
	await row(page, 'The lift').getByText('The lift is out of order').click({ force: true });
	await expect(page).toHaveURL(/\/repairs\/1$/);
	await expect(panel(page)).toHaveCount(0);
	await expect(bell(page, 2)).toBeVisible();
});

test('the bell goes on counting after the panel closed on a mark under way', async ({ page }) => {
	await page.clock.install();
	await openWith(page);
	await bell(page, 3).click();
	await page.evaluate(() => sessionStorage.setItem('house-holds', 'receipts'));
	await row(page, 'The lift').getByRole('button', { name: 'Mark as read' }).click();
	await expect(bell(page, 2)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel(page)).toHaveCount(0);
	await page.evaluate(() => sessionStorage.removeItem('house-holds'));
	for (const [key, unread] of [
		['late', 3],
		['later', 4]
	] as const) {
		await page.evaluate(
			(key) => Reflect.get(window, 'notices').list.push({ key, at: Date.now(), text: key }),
			key
		);
		await page.clock.runFor('01:00');
		await expect(bell(page, unread)).toBeVisible();
	}
});

test('the sidebar has room for the largest number, wide and narrowed', async ({ page }) => {
	await openWith(page, manyOf(120));
	const opener = button(page, 'Notices, more than 99 unread');
	const wide = await opener.getByText('99+').boundingBox();
	expect((wide?.x ?? 0) + (wide?.width ?? 0)).toBeLessThanOrEqual(280);
	await button(page, 'Toggle sidebar').click();
	await expect(page.locator('#sidebar')).toHaveCSS('width', '48px');
	const pill = await opener.getByText('99+').boundingBox();
	expect(pill?.x).toBeGreaterThanOrEqual(8);
	expect((pill?.x ?? 0) + (pill?.width ?? 0)).toBeLessThanOrEqual(42);
	await opener.click();
	await expect(row(page, 'Notice 0').first()).toBeVisible();
	expect((await panel(page).boundingBox())?.x).toBe(40);
});

test('the rows stay where they are after "Mark all as read"', async ({ page }) => {
	await openWith(page);
	await bell(page, 3).click();
	const first = row(page, 'The lift');
	await expect(first).toBeVisible();
	const before = await first.boundingBox();
	await button(page, 'Mark all as read').click();
	await expect(button(page, 'Mark all as read')).toHaveCount(0);
	expect(await first.boundingBox()).toEqual(before);
});

test.describe('on the phone', () => {
	test.use(PHONE);

	test('the panel comes from below over the menu, and a link closes both', async ({ page }) => {
		await openWith(page);
		await button(page, 'Open sidebar, notices: 3 unread').tap();
		await bell(page, 3).tap();
		await expect(row(page, 'The lift')).toBeVisible();
		await expect
			.poll(async () => {
				const box = await panel(page).boundingBox();
				return box && [box.x, box.width, Math.round(box.y + box.height)];
			})
			.toEqual([0, 390, 844]);
		const target = await cross(page, 'The lift').boundingBox();
		expect([target?.width, target?.height]).toEqual([40, 40]);
		await row(page, 'The lift').getByRole('link').tap();
		await expect(page).toHaveURL(/\/repairs\/1$/);
		await expect(panel(page)).toHaveCount(0);
		await expect(page.getByRole('dialog', { name: 'Sidebar' })).toHaveCount(0);
		await expect(button(page, 'Open sidebar, notices: 2 unread')).toBeVisible();
	});

	test('a press beside the panel leaves the menu open', async ({ page }) => {
		await openWith(page);
		await button(page, 'Open sidebar, notices: 3 unread').tap();
		await bell(page, 3).tap();
		await expect(row(page, 'The lift')).toBeVisible();
		await page.touchscreen.tap(350, 60);
		await expect(panel(page)).toHaveCount(0);
		await expect(page.getByRole('dialog', { name: 'Sidebar' })).toBeVisible();
	});
});

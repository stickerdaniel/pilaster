import { expect, type Locator, type Page } from '@playwright/test';
import { open, openBoard, set, test } from './demo.ts';

const [first] = set.persons;
if (!first) throw new Error('no person');

const person = (page: Page) => page.getByRole('button', { name: first.name });
const menu = (page: Page) => page.getByRole('menu');
const item = (page: Page, name: string) => page.getByRole('menuitem', { name });
const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 });

test.describe('at 1440 px', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('a person opens the menu of their name, moves in it and closes it with the keyboard', async ({
		page
	}) => {
		await openBoard(page, '/places');
		await expect(page.getByText('Board 2.3')).toBeVisible();
		await person(page).focus();
		await page.keyboard.press('Enter');
		await expect(item(page, 'Exhibits')).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(item(page, 'Museum shop')).toBeFocused();
		await expect(item(page, 'Museum shop')).toHaveAttribute('target', '_blank');
		await page.keyboard.press('ArrowDown');
		await expect(item(page, 'Keys')).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(item(page, 'Sign out')).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(menu(page)).toHaveCount(0);
		await expect(person(page)).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(item(page, 'Exhibits')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(heading(page)).toHaveText('Exhibits');
		await expect(menu(page)).toHaveCount(0);
	});

	test('a person signs out from the menu', async ({ page }) => {
		await openBoard(page, '/places');
		await person(page).click();
		await item(page, 'Sign out').click();
		await expect(page.getByRole('alertdialog', { name: 'Sign in' })).toBeVisible();
	});

	test('a person finds the demo by its sign in the tab and in the menu', async ({ page, few }) => {
		await open(page, few);
		const widths = (images: Locator) =>
			images.evaluateAll((all) =>
				Promise.all(
					all.map(async (each) => {
						const image = new Image();
						image.src =
							each instanceof HTMLLinkElement ? each.href : (each as HTMLImageElement).src;
						await image.decode();
						return image.naturalWidth;
					})
				)
			);
		const home = page.getByRole('link', { name: 'Pilaster admin', exact: true });
		await expect(home.locator('img')).toBeVisible();
		expect(await widths(home.locator('img'))).toEqual([expect.any(Number)]);
		expect(await widths(page.locator('link[rel$=icon]'))).toHaveLength(3);
	});

	test('a person sees the logo of the project in the menu and at the sign-in', async ({ page }) => {
		const drawn = (within: Locator) =>
			within.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth > 0);
		await openBoard(page, '/rooms');
		const home = page.getByRole('link', { name: 'Board', exact: true });
		await expect(home).toBeVisible();
		expect(await drawn(home)).toBe(true);
		await person(page).click();
		await item(page, 'Sign out').click();
		const signIn = page.getByRole('alertdialog', { name: 'Sign in' });
		await expect(signIn).toBeVisible();
		expect(await drawn(signIn)).toBe(true);
	});
});

test.describe('at 390 px', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('the menu opens above the name inside the sidebar, and a link closes both', async ({
		page
	}) => {
		await openBoard(page, '/places');
		await page.getByRole('button', { name: 'Open sidebar' }).click();
		await person(page).click();
		await expect(menu(page)).toBeVisible();
		const [popup, name] = await Promise.all([menu(page).boundingBox(), person(page).boundingBox()]);
		if (!popup || !name) throw new Error('not on the page');
		expect(popup.y + popup.height).toBeLessThanOrEqual(name.y);
		expect(Math.abs(popup.width - name.width)).toBeLessThan(1);
		await item(page, 'Exhibits').click();
		await expect(heading(page)).toHaveText('Exhibits');
		await expect(menu(page)).toHaveCount(0);
		await expect(page.getByRole('dialog', { name: 'Sidebar' })).toHaveCount(0);
	});
});

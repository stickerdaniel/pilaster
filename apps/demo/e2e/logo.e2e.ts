import { expect, type Locator, type Page } from '@playwright/test';
import { openBoard, signOut, test } from './demo.ts';
import { openHouse } from './house-menu.ts';

const home = (within: Page | Locator, name: string) =>
	within.getByRole('link', { name, exact: true });
const sidebar = (page: Page) => page.locator('#sidebar');
const rows = (within: Locator) =>
	within.getByRole('navigation', { name: 'Menu' }).getByRole('link');
const signIn = (page: Page) => page.getByRole('alertdialog', { name: 'Sign in' });
const bell = (page: Page) => page.getByRole('button', { name: 'Notices', exact: true });
const signs = (within: Locator) => within.locator('svg, img');
const narrow = async (page: Page) => {
	await page.getByRole('button', { name: 'Toggle sidebar' }).click();
	await expect(sidebar(page)).toHaveCSS('width', '48px');
};

const boxOf = async (sign: Locator) => {
	const { x, y, width, height } = await sign.evaluate((sign) => sign.getBoundingClientRect());
	return { x, y, width, height, middle: x + width / 2 };
};
const startOf = (link: Locator, name: string) =>
	link.evaluate((link, name) => {
		const words = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
		while (words.nextNode())
			if (words.currentNode.textContent === name) {
				const range = document.createRange();
				range.selectNodeContents(words.currentNode);
				return range.getBoundingClientRect().x;
			}
		throw new Error(`no text ${name}`);
	}, name);
const isDrawn = (sign: Locator) =>
	sign.evaluate((sign) =>
		sign instanceof HTMLImageElement
			? sign.naturalWidth > 0
			: sign instanceof SVGGraphicsElement && sign.getBBox().width > 0
	);

for (const { kind, title, path, file, first } of [
	{ kind: 'an icon', title: 'Shop', path: '/products', file: 'e2e/shop.html', first: 'Products' },
	{ kind: 'a picture', title: 'Board', path: '/places', file: 'e2e/board.html', first: 'Returns' }
]) {
	test(`${kind} as the logo stands over the icons of the menu and at the sign-in`, async ({
		page
	}) => {
		await openBoard(page, path, file);
		const link = home(sidebar(page), title);
		const logo = signs(link);
		const row = rows(sidebar(page)).first();
		await expect(row).toContainText(first);
		expect(await isDrawn(logo)).toBe(true);
		const wide = await boxOf(logo);
		expect(wide).toMatchObject({ width: 20, height: 20 });
		expect(wide.middle).toBe((await boxOf(signs(row).first())).middle);
		expect(await startOf(link, title)).toBe(await startOf(row, first));

		await narrow(page);
		await expect(link).toBeVisible();
		expect(await isDrawn(logo)).toBe(true);
		const small = await boxOf(logo);
		expect(small).toMatchObject({ width: 20, height: 20 });
		expect(small.middle).toBe((await boxOf(signs(row).first())).middle);

		await signOut(page);
		const above = signs(signIn(page)).first();
		await expect(above).toBeVisible();
		await expect.poll(() => isDrawn(above)).toBe(true);
		await expect(above).toHaveCSS('width', '32px');
		await expect(above).toHaveCSS('height', '32px');
		if (kind === 'an icon') await expect(above).toHaveCSS('stroke-width', '1.5px');
	});
}

test('a panel without a logo shows its title alone, over the icons of the menu', async ({
	page
}) => {
	await openBoard(page, '/guests', 'e2e/lodge.html');
	const link = home(sidebar(page), 'Lodge');
	const row = rows(sidebar(page)).first();
	await expect(row).toContainText('Guests');
	await expect(signs(link)).toHaveCount(0);
	expect(await startOf(link, 'Lodge')).toBe((await boxOf(signs(row).first())).x);

	await narrow(page);
	await expect(link).toHaveCount(0);
	expect((await boxOf(bell(page))).y).toBe(16);

	await signOut(page);
	const title = page.getByRole('heading', { name: 'Sign in' });
	await expect(title).toBeVisible();
	await expect(signs(signIn(page).locator('div', { has: title }))).toHaveCount(0);
});

test('the narrow menu without a logo and without the bell starts with its first page', async ({
	page
}) => {
	await openHouse(page);
	await expect(home(sidebar(page), 'Pilaster admin')).toBeVisible();
	await narrow(page);
	await expect(home(sidebar(page), 'Pilaster admin')).toHaveCount(0);
	await expect(bell(page)).toHaveCount(0);
	expect((await boxOf(page.getByRole('navigation', { name: 'Menu' }))).y).toBe(8);
});

test.describe('on the phone', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('the open menu names the panel, with a logo and without one', async ({ page }) => {
		const sheet = page.getByRole('dialog', { name: 'Sidebar' });
		for (const [file, path, title, count] of [
			['e2e/shop.html', '/products', 'Shop', 1],
			['e2e/lodge.html', '/guests', 'Lodge', 0]
		] as const) {
			await openBoard(page, path, file);
			await page.getByRole('button', { name: 'Open sidebar' }).click();
			await expect(home(sheet, title)).toBeInViewport();
			await expect(signs(home(sheet, title))).toHaveCount(count);
		}
	});
});

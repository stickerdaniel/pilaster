import { expect, type Locator, type Page } from '@playwright/test';
import { openBoard, signOut, test, visit } from './demo.ts';
import { openHouse } from './house-menu.ts';

const home = (within: Page | Locator, name: string) =>
	within.getByRole('link', { name, exact: true });
const sidebar = (page: Page) => page.locator('#sidebar');
const rows = (within: Locator) =>
	within.getByRole('navigation', { name: 'Menu' }).getByRole('link');
const signIn = (page: Page) => page.getByRole('alertdialog', { name: 'Sign in' });
const heading = (page: Page) => signIn(page).getByRole('heading', { level: 2 });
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
		await expect(heading(page)).toHaveText('Sign in');
		await expect(signIn(page)).toHaveAccessibleDescription('Sign in to open the admin.');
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
	const title = heading(page);
	await expect(title).toHaveText('Sign in to Lodge');
	await expect(page).toHaveTitle('Sign in to Lodge');
	await expect(signs(signIn(page).locator('div', { has: title }))).toHaveCount(0);
	const [whole, own] = await title.evaluate((title) =>
		[title.parentElement, title].map((part) => part?.getBoundingClientRect().height ?? 0)
	);
	expect(whole).toBeCloseTo(own ?? 0);
	await expect(signIn(page)).not.toHaveAttribute('aria-describedby');
});

test.describe('on a phone of 320 px', () => {
	test.use({ viewport: { width: 320, height: 640 } });

	const title = 'Donaudampfschifffahrtsgesellschaften and their warehouses';
	const path = `/sign-out?title=${encodeURIComponent(title)}`;

	test('the sign-in names the panel in its first frame, and nothing in it moves', async ({
		page
	}) => {
		await openBoard(page, path, 'e2e/sign-in.html');
		await expect(page.getByLabel('Email')).toBeFocused();
		await page.addInitScript(() => {
			const drawnFrames = new Set<string>();
			Object.assign(window, { drawnFrames });
			const look = () => {
				const heading = document.querySelector<HTMLElement>('[role=alertdialog] h2');
				const dialog = heading?.closest<HTMLElement>('[role=alertdialog]');
				if (dialog)
					drawnFrames.add(
						`${heading?.textContent}, ${heading?.offsetHeight} of ${dialog.offsetHeight}`
					);
				requestAnimationFrame(look);
			};
			look();
		});
		await visit(page, path);
		await expect(page.getByLabel('Email')).toBeFocused();
		await page.evaluate(
			() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
		);
		expect(await page.evaluate(() => Array.from(Reflect.get(window, 'drawnFrames')))).toEqual([
			expect.stringMatching(`^Sign in to ${title}, `)
		]);
	});

	test('a long title of a panel stands whole at the sign-in, on several lines', async ({
		page
	}) => {
		await openBoard(page, path, 'e2e/sign-in.html');
		await expect(heading(page)).toHaveText(`Sign in to ${title}`);
		await expect(page.getByLabel('Email')).toBeFocused();
		const { width, height, words } = await heading(page).evaluate((heading) => {
			const range = document.createRange();
			range.selectNodeContents(heading);
			const { width, height } = heading.getBoundingClientRect();
			return { width, height, words: range.getBoundingClientRect().width };
		});
		expect(words).toBeLessThanOrEqual(width);
		expect(height).toBeGreaterThan(48);
		await expect(signIn(page)).toBeInViewport({ ratio: 1 });
	});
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

for (const { kind, path, file, first, top, bells } of [
	{ kind: 'a logo', path: '/products', file: 'shop', first: 'Products', top: 96, bells: 1 },
	{ kind: 'no logo', path: '/guests', file: 'lodge', first: 'Guests', top: 56, bells: 1 },
	{ kind: 'no logo and no bell', path: '/rooms', file: 'house', first: 'Rooms', top: 8, bells: 0 }
]) {
	test(`the narrow menu of a panel with ${kind} stands still while the page opens`, async ({
		page
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('admin/sidebar', 'collapsed');
			const tops = new Set<number>();
			new MutationObserver(() => {
				const menu = document.querySelector('#sidebar nav');
				if (menu) tops.add(menu.getBoundingClientRect().y);
			}).observe(document, { subtree: true, childList: true });
			Object.assign(window, { topsOfMenu: () => [...tops] });
		});
		await openBoard(page, path, `e2e/${file}.html`);
		await expect(rows(sidebar(page)).first()).toContainText(first);
		await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
		await expect(bell(page)).toHaveCount(bells);
		expect(await page.evaluate(() => Reflect.get(window, 'topsOfMenu')())).toEqual([top]);
	});
}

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

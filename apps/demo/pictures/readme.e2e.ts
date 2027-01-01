import { glob, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { PRODUCT_NAME } from '#repo/core/internal';
import { pack, ROOT, runWithin } from '../../../release/pack.ts';
import { test } from '../e2e/day.ts';
import { copyExample, serve } from '../e2e/example.ts';

const PAGES = {
	dashboard: {
		height: 700,
		open: (page: Page) =>
			expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible()
	},
	list: {
		height: 860,
		open: async (page: Page) => {
			await follow(page, 'Orders');
			await page.getByRole('columnheader', { name: 'Ordered' }).getByRole('button').click();
			await page.waitForURL(/sort=/);
			await page.getByRole('button', { name: 'Numbers', exact: true }).click();
			await page.getByRole('columnheader').first().getByRole('checkbox').click();
			for (const nth of [3, 5, 6])
				await page.getByRole('row').nth(nth).getByRole('checkbox').click();
		}
	},
	record: {
		height: 920,
		open: async (page: Page) => {
			await follow(page, 'Products');
			await page.getByRole('main').getByRole('link', { name: 'Desk lamp' }).click();
			await expect(page.getByRole('heading', { level: 1, name: 'Desk lamp' })).toBeVisible();
		}
	}
};

const follow = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name, exact: true }).click();

const linkPackages = async (installed: string) => {
	const needed = createRequire(join(installed, 'package.json'))('./package.json').dependencies;
	for (const name of Object.keys(needed)) {
		const [from] = await Array.fromAsync(glob(`packages/*/node_modules/${name}`, { cwd: ROOT }));
		const link = join(installed, 'node_modules', name);
		await mkdir(dirname(link), { recursive: true });
		await symlink(join(ROOT, from ?? name), link);
	}
};

const pictureOf = async (page: Page) => {
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
	await page.mouse.move(2, 2);
	await expect(page.locator('[data-slot=skeleton]')).toHaveCount(0);
	let last: Buffer = Buffer.alloc(0);
	await expect
		.poll(
			async () => {
				const before = last;
				last = await page.screenshot();
				return last.equals(before);
			},
			{ intervals: [500] }
		)
		.toBe(true);
	return last;
};

test('the six pictures of the README show the sales example', async ({ browser }) => {
	const sales = await mkdtemp(join(ROOT, 'apps/demo/sales.local-'));
	try {
		await copyExample('sales', sales);
		const installed = join(sales, 'node_modules', PRODUCT_NAME);
		await pack(installed);
		await linkPackages(installed);
		await runWithin(sales, 'bunx', 'vite', 'build');
		const { address, stop } = await serve(sales, '--import', join(ROOT, 'test-day.setup.ts'));
		try {
			const drawn = new Map<string, Buffer>();
			for (const colorScheme of ['light', 'dark'] as const) {
				const page = await browser.newPage({ colorScheme });
				const errors: string[] = [];
				page.on('console', (line) => line.type() === 'error' && errors.push(line.text()));
				await page.goto(address);
				await page.getByLabel('Email').fill('ada@example.com');
				await page.getByLabel('Password', { exact: true }).fill('lovelace');
				await page.getByRole('button', { name: 'Sign in' }).click();
				for (const [name, { height, open }] of Object.entries(PAGES)) {
					await page.setViewportSize({ width: 1280, height });
					await open(page);
					drawn.set(`${name}-${colorScheme}.png`, await pictureOf(page));
				}
				expect(errors).toEqual([]);
				await page.close();
			}
			for (const [name, picture] of drawn)
				await writeFile(join(ROOT, '.github/pictures', name), picture);
		} finally {
			stop();
		}
	} finally {
		await rm(sales, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
	}
});

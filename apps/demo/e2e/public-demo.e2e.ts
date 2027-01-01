import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { build, preview } from 'vite';
import { test as onTestDay } from './day.ts';
import { signOut } from './demo.ts';
import { catchPickers } from './picker.ts';

const APP = join(import.meta.dirname, '../../public-demo');

const test = onTestDay.extend<object, { address: string }>({
	address: [
		async ({}, use) => {
			const outDir = await mkdtemp(join(tmpdir(), 'public-demo-'));
			const options = { root: APP, logLevel: 'warn', build: { outDir } } as const;
			await build(options);
			const server = await preview({ ...options, preview: { host: '127.0.0.1', port: 0 } });
			await use(server.resolvedUrls?.local[0] ?? '');
			await server.close();
			await rm(outDir, { recursive: true });
		},
		{ scope: 'worker' }
	]
});

const heading = (page: Page, name: string) =>
	page.getByRole('heading', { level: 1, name, exact: true });
const inMenu = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name, exact: true });
const rows = (page: Page) => page.locator('tbody').getByRole('row');

const open = async (page: Page, address: string, path = '') => {
	const asked: string[] = [];
	page.on('request', (request) => {
		const { href } = new URL(request.url());
		if (!href.startsWith(`${address}assets/`) && !request.isNavigationRequest()) asked.push(href);
	});
	await page.goto(`${address}${path}`);
	return asked;
};

test('a visitor saves, exports and imports a product, and no request leaves the browser', async ({
	page,
	address,
	browserName
}) => {
	await catchPickers(page, browserName);
	const asked = await open(page, address);
	await expect(heading(page, 'Sales')).toBeVisible();
	await expect(page.getByText('€48,253.50').first()).toBeVisible();
	await inMenu(page, 'Products').click();
	await expect(rows(page)).toHaveCount(12);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Export 12 products' }).click()
	]);
	const saved = await readFile(await download.path(), 'utf8');
	await page.getByRole('link', { name: 'Import products' }).click();
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Choose file' }).click()
	]);
	const buffer = Buffer.from(saved.replace('"119"', '"125"'));
	await chooser.setFiles({ name: 'products.csv', mimeType: 'text/csv', buffer });
	await page.getByRole('button', { name: 'Check 12 rows' }).click();
	await page.getByRole('radio', { name: 'Change them' }).click();
	await page.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
	await expect(rows(page).filter({ hasText: 'Desk lamp' })).toContainText('€125.00');
	await page.reload();
	await expect(rows(page).filter({ hasText: 'Desk lamp' })).toContainText('€119.00');
	expect(asked).toEqual([]);
});

test('a visitor signs in as the second person, in every tab', async ({
	page,
	address,
	context
}) => {
	await open(page, address, 'coupons');
	await expect(rows(page)).toHaveCount(2);
	const other = await context.newPage();
	await open(other, address, 'products');
	await expect(rows(other)).toHaveCount(12);
	await signOut(page);
	await page.getByLabel('Email').fill('grace@example.com');
	await page.getByLabel('Password', { exact: true }).fill('hopper');
	await page.getByRole('button', { name: 'Sign in' }).click();
	for (const tab of [page, other]) {
		await expect(tab.locator('#sidebar')).toContainText('Grace');
		await expect(inMenu(tab, 'Products')).toBeVisible();
		await expect(inMenu(tab, 'Coupons')).toHaveCount(0);
		await inMenu(tab, 'Products').click();
		await expect(rows(tab)).toHaveCount(12);
	}
});

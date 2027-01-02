import { expect, type Page } from '@playwright/test';
import { open, set, signOut, test, visit } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const file = 'e2e/below.html';

const heading = (page: Page, name: string) =>
	page.getByRole('heading', { level: 1, name, exact: true });
const pathOf = (page: Page) => new URL(page.url()).pathname;

test('every link of a panel under /admin stays there', async ({ page, start }) => {
	const demo = await start(few);
	const { settled } = await open(page, demo, { path: '/admin', file });
	await settled(/\.js$/);
	const [room] = set.rooms;
	for (const path of [
		'/admin',
		'/admin/bookings',
		'/admin/bookings/calendar',
		'/admin/repairs?search=nothing-has-this-name',
		'/admin/overdue?search=nothing-has-this-name',
		`/admin/rooms/${room?.id}`,
		`/admin/rooms/${room?.id}/edit`,
		'/admin/house-rules'
	]) {
		await visit(page, path);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await settled(/\.js$/);
		const links = await page
			.locator('a[href^="/"]')
			.evaluateAll((all) => all.map((link) => link.getAttribute('href') ?? ''));
		expect(links.length).toBeGreaterThan(5);
		expect(links.filter((link) => !/^\/admin(\/|$)/.test(link))).toEqual([]);
	}
});

test('a person works, goes back, reloads and signs out under /admin', async ({ page, start }) => {
	await open(page, await start(few), { path: '/admin', file });
	await page.getByRole('link', { name: 'Parts', exact: true }).first().click();
	await expect(heading(page, 'Parts')).toBeVisible();
	expect(pathOf(page)).toBe('/admin/parts');
	const part = page.locator('tbody').getByRole('link').first();
	const name = await part.innerText();
	await part.click();
	await expect(heading(page, name)).toBeVisible();
	expect(pathOf(page)).toMatch(/^\/admin\/parts\/[^/]+$/);
	await page.reload();
	await expect(heading(page, name)).toBeVisible();
	await page.goBack();
	await expect(heading(page, 'Parts')).toBeVisible();
	await page.keyboard.press('ControlOrMeta+k');
	await page.getByRole('combobox', { name: 'Search' }).fill('House rules');
	await page.keyboard.press('Enter');
	await expect.poll(() => pathOf(page)).toBe('/admin/house-rules');
	await visit(page, '/admin/nothing');
	await expect(page.getByText('This page does not exist.')).toBeVisible();
	await signOut(page);
	await expect(page.getByRole('alertdialog', { name: 'Sign in' })).toBeVisible();
	await expect.poll(() => pathOf(page)).toBe('/admin');
	await visit(page, '/admin/sign-out');
	await expect.poll(() => pathOf(page)).toBe('/admin');
});

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { firstFocus, open, openBoard, test, three, visit } from './demo.ts';

const [booking] = three.bookings as [(typeof three.bookings)[number]];
const RECORD = `/bookings/${booking.id}`;
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SWITCH = '**/assets/language-switch-*.js';

const holdDrawer = async (page: Page, fails = false) => {
	const gate = Promise.withResolvers<void>();
	const asked: string[] = [];
	await page.route('**/assets/*.js', async (route) => {
		const { pathname } = new URL(route.request().url());
		if (!(await readFile(join(DIST, pathname), 'utf8')).includes('--drawer-swipe-progress'))
			return route.fallback();
		asked.push(pathname);
		if (fails) return route.abort();
		await gate.promise;
		return route.fallback();
	});
	return { asked, release: gate.resolve };
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const drawer = (page: Page) => page.locator('[data-slot=drawer-content]');
const editOnPhone = async (page: Page) => {
	await button(page, 'More actions').click();
	await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
};
const reason = (page: Page) => page.getByRole('textbox', { name: 'Reason (optional)' });

test('a person at a wide window edits a record without the code of a drawer', async ({
	page,
	few
}) => {
	await page.setViewportSize(WIDE);
	const { asked } = await holdDrawer(page);
	const { settled } = await open(page, few, { path: RECORD });
	await settled();
	await button(page, 'Edit').click();
	await firstFocus(page);
	expect(asked).toEqual([]);
});

test('the drawer of a phone is on its way together with the form, which opens in it', async ({
	page,
	few
}) => {
	await page.setViewportSize(PHONE);
	const { asked, release } = await holdDrawer(page);
	const form = Promise.withResolvers<void>();
	await page.route('**/assets/record-*.js', async (route) => {
		await form.promise;
		await route.fallback();
	});
	await open(page, few, { path: RECORD });
	await expect.poll(() => asked.length).toBe(1);
	form.resolve();
	await editOnPhone(page);
	await expect(page).toHaveURL(/\/edit$/);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	release();
	await firstFocus(page);
	await expect(drawer(page)).toBeVisible();
});

test('a person on a phone saves a form whose drawer is lost', async ({ page, start }) => {
	await page.setViewportSize(PHONE);
	await holdDrawer(page, true);
	await open(page, await start(three), { path: RECORD });
	await editOnPhone(page);
	await firstFocus(page);
	await expect(drawer(page)).toHaveCount(0);
	await reason(page).fill('Choir');
	await button(page, 'Save').click();
	await expect(page.getByText(`${booking.code} saved`)).toBeVisible();
});

test('a form keeps its text when its window becomes narrow and the drawer comes later', async ({
	page,
	few
}) => {
	await page.setViewportSize(WIDE);
	const { asked, release } = await holdDrawer(page);
	await open(page, few, { path: `${RECORD}/edit` });
	await firstFocus(page);
	await reason(page).fill('Choir');
	await page.setViewportSize(PHONE);
	await expect.poll(() => asked.length).toBe(1);
	await expect(reason(page)).toHaveValue('Choir');
	release();
	await expect(drawer(page)).toBeVisible();
	await expect(reason(page)).toHaveValue('Choir');
});

test('only a form in three languages waits for their switch, and says it when it is lost', async ({
	page
}) => {
	const asked: string[] = [];
	await openBoard(page, '/orders/new');
	await firstFocus(page);
	await page.route(SWITCH, (route) => {
		asked.push(route.request().url());
		return route.abort();
	});
	await visit(page, '/orders/new');
	await firstFocus(page);
	expect(asked).toEqual([]);
	await visit(page, '/exhibits/new');
	await expect(page.getByRole('alert')).toHaveText('The form did not arrive. Load it again');
	expect(asked).not.toEqual([]);
	await page.unroute(SWITCH);
	await page.getByRole('link', { name: 'Load it again' }).click();
	await expect(page.getByRole('radiogroup', { name: 'Language' })).toBeVisible();
});

test('a person on a phone who goes back before the drawer is there sees no other dialog first', async ({
	page
}) => {
	await page.setViewportSize(PHONE);
	await openBoard(page, '/studios/s', 'e2e/studio.html');
	const { asked, release } = await holdDrawer(page);
	await visit(page, '/studios/s');
	await page.evaluate(() => window.started);
	await page.evaluate(() => window.house.change({ capacity: 4 }, 'reception'));
	await expect.poll(() => asked.length).toBe(1);
	const code = page.waitForResponse('**/assets/go-back-*.js');
	await page.getByRole('button', { name: /^Go back to this/ }).click();
	await code;
	await page.waitForTimeout(500);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	release();
	await firstFocus(page);
	await expect(drawer(page)).toBeVisible();
});

import { expect, type Page } from '@playwright/test';
import { open, sendAtOnce, set, tabTo, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };
const [target] = set.repairs.filter(({ archived }) => !archived) as [(typeof set.repairs)[number]];
const gone = set.repairs.filter(({ archived }) => archived).length;
const PAGE = `/repairs/${target.id}`;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const way = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Repairs' }).getByRole('link', { name });
const archive = (page: Page) =>
	sendAtOnce(page, 'ArchiveRepair', () => button(page, 'Archive').click());
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' });
const restored = (page: Page) => page.getByText(`${target.title} is restored`);
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const held = (page: Page) => page.locator('[data-slot=toaster][data-expanded]');
const staying = (page: Page) => page.locator('[data-slot=toast]:not([data-ending-style])');

for (const width of [1440, 390])
	test(`the keyboard changes between the two lists at ${width} px, and the link keeps the focus`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: '/repairs?internal=false' });
		await expect(way(page, 'Active')).toHaveAttribute('aria-current', 'page');
		await tabTo(way(page, 'Active'));
		await page.keyboard.press('Tab');
		await expect(way(page, 'Archived')).toBeFocused();
		await expect(page).toHaveURL(/\/repairs\?internal=false$/);
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/repairs\?internal=false&archived=true$/);
		await expect(way(page, 'Archived')).toHaveAttribute('aria-current', 'page');
		await expect(way(page, 'Archived')).toBeFocused();
		await page.goBack();
		await expect(way(page, 'Active')).toHaveAttribute('aria-current', 'page');
	});

test('the link to the archived ones opens in a tab of the browser', async ({ page, start }) => {
	await open(page, await start(few), { path: '/repairs' });
	await expect(way(page, `Archived ${gone}`)).toBeVisible();
	const opens = page.context().waitForEvent('page');
	await way(page, 'Archived').click({ modifiers: ['ControlOrMeta'] });
	await expect.poll(async () => (await opens).url()).toMatch(/\/repairs\?archived=true$/);
	await expect(page).toHaveURL(/\/repairs$/);
});

test('the keys for undo bring a repair back from its page, and a field keeps them', async ({
	page,
	start
}) => {
	const { settled } = await open(page, await start(few), { path: PAGE });
	await settled();
	await archive(page);
	await expect(undo(page)).toBeVisible();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(restored(page)).toBeVisible();
	await expect(button(page, 'Archive')).toBeVisible();

	await archive(page);
	await expect(undo(page)).toBeVisible();
	await page.getByRole('link', { name: 'Repairs' }).last().click();
	const search = page.getByRole('searchbox', { name: 'Search active repairs' });
	await search.fill('lamp');
	await search.press('ControlOrMeta+z');
	await expect(search).not.toHaveValue('lamp');
	await expect(undo(page)).toBeVisible();
	await expect(restored(page)).toHaveCount(0);
});

test('the message waits while it has the pointer or the focus, and leaves 10 seconds after', async ({
	page,
	start
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.clock.install();
	const { settled } = await open(page, await start(few), { path: PAGE });
	await settled();
	await archive(page);
	await undo(page).hover();
	await expect(held(page)).toHaveCount(1);
	await page.clock.runFor(30_000);
	await expect(staying(page)).toHaveCount(1);
	await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
	await page.mouse.move(0, 0);
	await expect(held(page)).toHaveCount(0);
	await page.keyboard.press('F6');
	await tabTo(undo(page));
	await expect(held(page)).toHaveCount(1);
	await page.clock.runFor(30_000);
	await expect(undo(page)).toBeFocused();
	await heading(page).focus();
	await expect(held(page)).toHaveCount(0);
	await page.clock.runFor(9_000);
	await expect(staying(page)).toHaveCount(1);
	await page.clock.runFor(3_000);
	await expect(staying(page)).toHaveCount(0);
	await page.clock.resume();
	await expect(undo(page)).toHaveCount(0);
	await page.keyboard.press('ControlOrMeta+z');
	await page.clock.runFor(3_000);
	await expect(button(page, 'Restore')).toBeVisible();
	await expect(restored(page)).toHaveCount(0);
});

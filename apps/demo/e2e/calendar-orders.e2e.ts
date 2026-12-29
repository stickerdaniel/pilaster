import { expect, type Page } from '@playwright/test';
import { atNow, block, hourOn } from './calendar.ts';
import { openBoard, test } from './demo.ts';
import type {} from './yard.ts';

test.use({ timezoneId: 'Europe/Berlin', viewport: { width: 1440, height: 900 } });

const paint = (page: Page) => block(page, /^Paint/);
const note = (page: Page) => page.getByRole('group', { name: 'Not moved' });
const press = async (page: Page, ...keys: readonly string[]) => {
	await expect(paint(page)).toBeFocused();
	for (const key of keys) await page.keyboard.press(key);
};
type Yard = Window['yard'];
const change = (page: Page, changes: Parameters<Yard['change']>[0]) =>
	page.evaluate((changes) => window.yard.change(changes), changes);
const close = (page: Page, gate: Parameters<Yard['close']>[0]) =>
	page.evaluate((gate) => window.yard.close(gate), gate);
const open = (page: Page, gate: Parameters<Yard['open']>[0]) =>
	page.evaluate((gate) => window.yard.open(gate), gate);
const stored = (page: Page) => page.evaluate(() => window.yard.stored());
const EVENING = { start: hourOn(0, 18), end: hourOn(0, 19) };

const start = async (page: Page) => {
	await atNow(page);
	await openBoard(page, '/shifts/calendar?view=day&day=2026-12-28', 'e2e/yard.html');
	await expect(paint(page)).toHaveAccessibleName(/^Paint, North, .* 12 – 2pm$/);
	await paint(page).focus();
};

test('a time behind a bay that is still being saved leaves the time of somebody else', async ({
	page
}) => {
	await start(page);
	await close(page, 'writes');
	await press(page, 'Space', 'ArrowRight', 'Enter');
	await expect(paint(page)).toHaveAccessibleName(/^Paint, South/);
	await change(page, EVENING);
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await open(page, 'writes');
	await expect(note(page).getByRole('alert')).toHaveText(/changed it to Mon.* 6:00\sPM/);
	await expect.poll(() => stored(page)).toMatchObject({ ...EVENING, bayId: 'b' });
});

test('a time after a saved bay leaves the time that no read showed yet', async ({ page }) => {
	await start(page);
	await change(page, EVENING);
	await close(page, 'reads');
	await press(page, 'Space', 'ArrowRight', 'Enter');
	await expect(page.getByText(/^Moved to .*South$/)).toBeVisible();
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect(note(page).getByRole('alert')).toHaveText(/changed it to Mon.* 6:00\sPM/);
	await expect.poll(() => stored(page)).toMatchObject({ ...EVENING, bayId: 'b' });
});

test('a second time goes through when somebody else changed the task alone', async ({ page }) => {
	await start(page);
	await change(page, { task: 'Paint it' });
	await close(page, 'writes');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect(paint(page)).toHaveAccessibleName(/ 12:15 – 2:15pm$/);
	await press(page, 'Space', 'ArrowDown');
	await open(page, 'writes');
	await expect(page.getByText('Moved to Mon, 12:15 – 2:15pm')).toBeVisible();
	await press(page, 'Enter');
	await expect(page.getByText('Moved to Mon, 12:30 – 2:30pm')).toBeVisible();
	const wanted = { start: hourOn(0, 12.5), end: hourOn(0, 14.5), task: 'Paint it' };
	await expect.poll(() => stored(page)).toMatchObject(wanted);
});

test('a bay behind an Undo leaves the bay of somebody else', async ({ page }) => {
	await start(page);
	await change(page, { bayId: 'c' });
	await close(page, 'reads');
	await press(page, 'Space', 'ArrowDown', 'Enter');
	await expect(page.getByText('Moved to Mon, 12:15 – 2:15pm')).toBeVisible();
	await close(page, 'writes');
	await press(page, 'ControlOrMeta+z');
	await expect(paint(page)).toHaveAccessibleName(/^Paint, North, .* 12 – 2pm$/);
	await press(page, 'Space', 'ArrowRight', 'Enter');
	await open(page, 'writes');
	await expect(note(page).getByRole('alert')).toHaveText(/changed it to East/);
	await expect.poll(() => stored(page)).toMatchObject({ bayId: 'c', start: hourOn(0, 12) });
});

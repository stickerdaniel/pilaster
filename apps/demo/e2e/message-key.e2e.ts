import { expect, type Page } from '@playwright/test';
import { firstFocus, open, set, standsStill, tabTo, test } from './demo.ts';

const LONG = 40;
const repairs = set.repairs
	.filter(({ archived, cost }) => !archived && cost !== null)
	.slice(0, LONG)
	.map((repair) => ({ ...repair, internal: false }));
const long = { ...set, bookings: set.bookings.slice(0, 8), quotes: [], repairs };
const [first] = repairs as [(typeof repairs)[number]];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const messages = (page: Page) => page.getByRole('region', { name: 'Notifications' });
const message = (page: Page) => page.locator('[data-slot=toast]:not([data-ending-style])');
const undo = (page: Page) => message(page).getByRole('button', { name: /^Undo/ });
const costIn = (page: Page, row: number) =>
	page.locator('tbody tr').nth(row).locator('[data-cell="cost"]');
const question = (page: Page) => page.getByRole('dialog', { name: /^Plan/ });

const changeCost = async (page: Page, row: number) => {
	const cell = costIn(page, row);
	await expect(cell).toBeVisible();
	const before = (await cell.textContent()) ?? '';
	await cell.focus();
	await page.keyboard.press('Enter');
	await page.keyboard.type('4321');
	await page.keyboard.press('Enter');
	await expect(cell).toContainText('4,321');
	await page.keyboard.press('Escape');
	await expect(undo(page)).toBeVisible();
	return before;
};
const keepMessage = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('blur')));
const goToUndo = async (page: Page) => {
	await page.keyboard.press('F6');
	await expect(messages(page)).toBeFocused();
	await tabTo(undo(page));
};
const goOn = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('focus')));

test('F6 leads from the top of a long list to Undo and back to the same cell', async ({
	page,
	start
}) => {
	await open(page, await start(long), { path: '/repairs' });
	await changeCost(page, 0);
	await keepMessage(page);
	await costIn(page, 2).focus();
	await page.keyboard.press('F6');
	await expect(messages(page)).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(message(page)).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(undo(page)).toBeFocused();
	await page.keyboard.press('F6');
	await expect(costIn(page, 2)).toBeFocused();
	await expect(message(page)).toBeVisible();
});

test('Undo with the keyboard leads back to the cell, and the message goes after its time', async ({
	page,
	start
}) => {
	await open(page, await start(long), { path: '/repairs' });
	const before = await changeCost(page, 0);
	await costIn(page, 2).focus();
	await goToUndo(page);
	await page.keyboard.press('Enter');
	await expect(costIn(page, 0)).toHaveText(before);
	await expect(undo(page)).toHaveCount(0);
	await expect(costIn(page, 2)).toBeFocused();
	await expect(message(page)).toHaveCount(0, { timeout: 15_000 });
	await expect(costIn(page, 2)).toBeFocused();
});

test('Escape closes the message and leads back to the cell', async ({ page, start }) => {
	await open(page, await start(long), { path: '/repairs' });
	await changeCost(page, 0);
	await goToUndo(page);
	await page.keyboard.press('Escape');
	await expect(message(page)).toHaveCount(0);
	await expect(costIn(page, 1)).toBeFocused();
});

test('F6 leads from a question to the message and back, and the question stays', async ({
	page,
	start
}) => {
	await open(page, await start(long), { path: '/repairs' });
	await changeCost(page, 0);
	await keepMessage(page);
	await page
		.getByRole('button', { name: /^Actions for/ })
		.nth(3)
		.click();
	await page.getByRole('menuitem', { name: 'Plan repair' }).click();
	await firstFocus(page);
	await standsStill(page);
	const due = question(page).getByLabel('Due on');
	await due.fill('2027-03-01');
	await expect(due).toBeFocused();
	await goToUndo(page);
	await page.keyboard.press('F6');
	await expect(due).toBeFocused();
	await goToUndo(page);
	await page.keyboard.press('Escape');
	await expect(message(page)).toHaveCount(0);
	await expect(due).toBeFocused();
	await expect(due).toHaveValue('2027-03-01');
});

test('Undo from an open form leads back to the field', async ({ page, start }) => {
	await open(page, await start(long), { path: `/repairs/${first.id}` });
	await button(page, 'Edit').click();
	await page.getByLabel('Title').fill('Wrong title');
	await button(page, 'Save').click();
	await expect(message(page)).toContainText('Wrong title saved');
	await keepMessage(page);
	await button(page, 'Edit').click();
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await expect(title).toBeFocused();
	await standsStill(page);
	await goToUndo(page);
	await goOn(page);
	await page.keyboard.press('Enter');
	await expect(undo(page)).toHaveCount(0);
	await expect(title).toBeFocused();
	await expect(message(page)).toHaveCount(0, { timeout: 15_000 });
});

for (const key of ['F6', 'Escape'])
	test(`${key} leads back to the button of a list that has closed meanwhile`, async ({
		page,
		start
	}) => {
		await open(page, await start(long), { path: '/repairs' });
		await changeCost(page, 0);
		await keepMessage(page);
		await tabTo(button(page, 'Columns'));
		await page.keyboard.press('Enter');
		const columns = page.getByRole('dialog', { name: 'Columns' });
		await tabTo(columns.getByRole('checkbox').nth(1));
		await page.keyboard.press('F6');
		await expect(messages(page)).toBeFocused();
		await expect(columns).toHaveCount(0);
		await page.keyboard.press(key);
		await expect(button(page, 'Columns')).toBeFocused();
		await expect(message(page)).toBeVisible();
	});

test('a person who leaves the message with Tab stays where they are', async ({ page, start }) => {
	await open(page, await start(long), { path: '/repairs' });
	await changeCost(page, 0);
	await goToUndo(page);
	await page.keyboard.press('Tab');
	await expect(undo(page)).not.toBeFocused();
	await goOn(page);
	await expect(page.locator('[data-slot=toast]')).toHaveCount(0, { timeout: 15_000 });
	expect(await page.evaluate(() => document.activeElement?.localName)).toBe('body');
});

for (const key of ['F6', 'Escape'])
	test(`${key} leads back to the cell after a look at another window`, async ({ page, start }) => {
		await open(page, await start(long), { path: '/repairs' });
		await changeCost(page, 0);
		await goToUndo(page);
		await undo(page).evaluate((element) => {
			element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
			dispatchEvent(new Event('blur'));
			dispatchEvent(new Event('focus'));
			element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
		});
		await expect(undo(page)).toBeFocused();
		await page.keyboard.press(key);
		await expect(costIn(page, 1)).toBeFocused();
		await expect(message(page)).toHaveCount(key === 'F6' ? 1 : 0);
	});

const leaveCellForMessages = (page: Page, when: 'before' | 'after') =>
	page.evaluate(async (when) => {
		const press = (key: string) =>
			(document.activeElement ?? document.body).dispatchEvent(
				new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
			);
		if (when === 'before') {
			press('Escape');
			press('F6');
			return;
		}
		const { focus } = HTMLElement.prototype;
		const cellWouldTakeFocus = new Promise<void>((resolve) => {
			HTMLTableCellElement.prototype.focus = () => resolve();
		});
		press('Escape');
		await cellWouldTakeFocus;
		HTMLTableCellElement.prototype.focus = focus;
		if (document.activeElement !== document.body) throw new Error('The focus is still in the page');
		press('F6');
	}, when);

for (const key of ['F6', 'Escape'])
	for (const when of ['before', 'after'] as const)
		test(`${key} leads back to the cell that a person left ${when} its field was gone`, async ({
			page,
			start
		}) => {
			await open(page, await start(long), { path: '/repairs' });
			await costIn(page, 0).focus();
			await page.keyboard.press('Enter');
			await page.keyboard.type('4321');
			await page.keyboard.press('Enter');
			await expect(undo(page)).toBeVisible();
			await expect(costIn(page, 1).locator('input')).toBeFocused();
			await leaveCellForMessages(page, when);
			await expect(messages(page)).toBeFocused();
			await expect(costIn(page, 1).locator('input')).toHaveCount(0);
			await tabTo(undo(page));
			await page.keyboard.press(key);
			await expect(costIn(page, 1)).toBeFocused();
			await expect(message(page)).toHaveCount(key === 'F6' ? 1 : 0);
		});

test('F6 leads back to the title of the row that a person left before its field was gone', async ({
	page,
	start
}) => {
	await open(page, await start(long), { path: '/repairs' });
	await changeCost(page, 0);
	await keepMessage(page);
	const title = page.locator('tbody tr').nth(2).locator('[data-row-link]');
	await title.focus();
	await page.keyboard.press('F2');
	await expect(page.locator('tbody tr').nth(2).getByRole('textbox')).toBeFocused();
	await leaveCellForMessages(page, 'before');
	await expect(messages(page)).toBeFocused();
	await expect(title).toBeVisible();
	await page.keyboard.press('F6');
	await expect(title).toBeFocused();
});

test('without a message F6 stays with the browser', async ({ page, start }) => {
	await open(page, await start(long), { path: '/repairs' });
	await costIn(page, 0).focus();
	await page.evaluate(() => {
		addEventListener('keydown', ({ key, defaultPrevented }) => {
			document.body.dataset['pressed'] = `${key} ${defaultPrevented}`;
		});
	});
	await page.keyboard.press('F6');
	await expect(page.locator('body')).toHaveAttribute('data-pressed', 'F6 false');
});

for (const width of [1440, 390])
	test(`the list of all keys names F6 at ${width} px`, async ({ page, start }) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(long), { path: '/repairs' });
		await costIn(page, 0).waitFor();
		await page.keyboard.press('?');
		const keys = page.getByRole('dialog', { name: 'Keys' });
		await expect(keys.getByText('Go to the messages and back')).toBeVisible();
		await expect(keys.getByText('F6', { exact: true })).toBeVisible();
	});

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { open, openBoard, tabTo, test } from './demo.ts';
import { fingerOn } from './finger.ts';
import {
	button,
	expectPins,
	field,
	filmPins,
	FIRST,
	listOf,
	openHouse,
	panel,
	seenPins
} from './house-menu.ts';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const pin = (page: Page, name: string) =>
	listOf(page, 'Pinned').getByRole('link', { name, exact: true });
const handle = (page: Page, name: string) => button(page, `Move ${name}`);
const expectOrder = (page: Page, names: readonly string[]) =>
	expect
		.poll(() =>
			listOf(page, 'Pinned')
				.getByRole('button', { name: /^Unpin / })
				.evaluateAll((all) => all.map((each) => each.getAttribute('aria-label')?.slice(6)))
		)
		.toEqual(names);
const arrange = async (page: Page) => {
	await button(page, 'Arrange the pins').click();
	await expect(handle(page, 'Rooms')).toBeVisible();
};
const status = (page: Page) => page.locator('[data-slot=sortable-list-status]');
const middleOf = async (page: Page, name: string) => {
	const box = await handle(page, name).boundingBox();
	if (!box) throw new Error(`${name} has no handle`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height };
};
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

const codeOf = (page: Page) => {
	const loaded = new Set<string>();
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (pathname.endsWith('.js')) loaded.add(pathname);
	});
	return async () => {
		const codes = await Promise.all([...loaded].map((file) => readFile(join(DIST, file), 'utf8')));
		return {
			menu: codes.some((code) => code.includes('What you open will appear here.')),
			panel: codes.some((code) => code.includes('Find a resource...')),
			sorting: codes.some((code) => code.includes('sortable-list-item'))
		};
	};
};

test('a mouse drags a pin by its handle alone, and the order stays after a reload', async ({
	page
}) => {
	await openHouse(page);
	await arrange(page);
	const beside = await middleOf(page, 'People');
	const top = await middleOf(page, 'Rooms');
	await page.mouse.move(beside.x + 90, beside.y);
	await page.mouse.down();
	await page.mouse.move(beside.x + 90, top.y - 4, { steps: 6 });
	await page.mouse.up();
	const { x, y } = await middleOf(page, 'Rooms');
	const to = await middleOf(page, 'Repairs');
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x, to.y + 4, { steps: 6 });
	await page.mouse.up();
	const order = ['Bookings', 'Repairs', 'Rooms', 'People', 'Parcels'];
	await expectOrder(page, order);
	await button(page, 'Done with the pins').click();
	await expectPins(page, order);
	await page.reload();
	await expectPins(page, order);
});

test('the keyboard moves a pin on its handle, and a person hears each step', async ({ page }) => {
	await openHouse(page);
	await arrange(page);
	await tabTo(handle(page, 'Bookings'));
	await page.keyboard.press('Enter');
	await expect(status(page)).toHaveText(
		'Bookings lifted from number 2 of 5. The arrows move it, Enter places it, Escape puts it back.'
	);
	await page.keyboard.press('ArrowDown');
	await expect(status(page)).toHaveText('Bookings will go to number 3 of 5.');
	await page.keyboard.press('Home');
	await expect(status(page)).toHaveText('Bookings will go to number 1 of 5.');
	await page.keyboard.press('Escape');
	await expect(status(page)).toHaveText('Bookings is back at number 2 of 5.');
	await expect(handle(page, 'Bookings')).toBeFocused();
	await expectOrder(page, FIRST);
	await page.keyboard.press('Space');
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await expect(status(page)).toHaveText('Bookings is now number 5 of 5.');
	await expectOrder(page, ['Rooms', 'Repairs', 'People', 'Parcels', 'Bookings']);
	await expect(handle(page, 'Bookings')).toBeFocused();
});

test('two clicks on two handles move a pin', async ({ page }) => {
	await openHouse(page);
	await arrange(page);
	await handle(page, 'Parcels').click();
	await handle(page, 'Bookings').click();
	await expectOrder(page, ['Rooms', 'Parcels', 'Bookings', 'Repairs', 'People']);
});

test('Alt and an arrow move the pin that has the focus, and the focus goes along', async ({
	page
}) => {
	await openHouse(page);
	await tabTo(pin(page, 'Repairs'));
	await page.keyboard.press('Alt+ArrowUp');
	await expectPins(page, ['Rooms', 'Repairs', 'Bookings', 'People', 'Parcels']);
	await expect(pin(page, 'Repairs')).toBeFocused();
	await page.keyboard.press('Alt+ArrowUp');
	await expectPins(page, ['Repairs', 'Rooms', 'Bookings', 'People', 'Parcels']);
	await page.keyboard.press('Alt+ArrowUp');
	await page.keyboard.press('Alt+ArrowDown');
	await expectPins(page, ['Rooms', 'Repairs', 'Bookings', 'People', 'Parcels']);
	await expect(pin(page, 'Repairs')).toBeFocused();
});

test('a person finds a resource by its other word, opens it with Enter, and it stands under "Recent"', async ({
	page
}) => {
	await openHouse(page);
	await button(page, 'All resources').click();
	await expect(field(page)).toBeFocused();
	await page.keyboard.type('pin');
	await expect(panel(page).getByRole('link')).toHaveText([/^Door codes/]);
	await page.keyboard.press('ArrowDown');
	await expect(panel(page).getByRole('link', { name: /^Door codes/ })).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(field(page)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(heading(page, 'Door codes')).toBeVisible();
	await expect(panel(page)).toHaveCount(0);
	await expect(listOf(page, 'Recent').getByRole('link')).toHaveText(['Door codes']);
});

test('Escape clears the field, closes the panel, and gives the focus back', async ({ page }) => {
	await openHouse(page);
	await tabTo(button(page, 'All resources'));
	await page.keyboard.press('Enter');
	await expect(field(page)).toBeFocused();
	await page.keyboard.type('door');
	await page.keyboard.press('Escape');
	await expect(field(page)).toHaveValue('');
	await expect(panel(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(panel(page)).toHaveCount(0);
	await expect(button(page, 'All resources')).toBeFocused();
});

test('the menu keeps its pins over a reload while a pin is on its way', async ({ page }) => {
	await openHouse(page);
	await expectPins(page, FIRST);
	await page.evaluate(() => localStorage.setItem('house-delay', '2500'));
	await button(page, 'All resources').click();
	await field(page).fill('keys');
	await button(page, 'Pin Keys').click();
	const pins = [...FIRST, 'Keys'];
	await expectPins(page, pins);
	await filmPins(page);
	await page.reload();
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('house') ?? ''))
		.toContain('Keys');
	await page.waitForTimeout(500);
	expect(await seenPins(page)).toEqual([pins.join()]);
});

test('a person who opens the panel over http has their own list and keeps a pin', async ({
	page
}) => {
	await openBoard(page, '/rooms', 'e2e/house.html', undefined, 'http://panel.example');
	expect(await page.evaluate(() => 'randomUUID' in crypto)).toBe(false);
	await expectPins(page, FIRST);
	await button(page, 'All resources').click();
	await field(page).fill('keys');
	await button(page, 'Pin Keys').click();
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('house') ?? ''))
		.toContain('Keys');
	await page.reload();
	await expectPins(page, [...FIRST, 'Keys']);
});

test('after "Unpin" the focus goes to the next row, at the end to the row before, and last to "All resources"', async ({
	page
}) => {
	await openHouse(page);
	await arrange(page);
	await tabTo(button(page, 'Unpin People'));
	for (const next of ['Parcels', 'Repairs', 'Bookings', 'Rooms']) {
		await page.keyboard.press('Enter');
		await expect(button(page, `Unpin ${next}`)).toBeFocused();
	}
	await expectOrder(page, ['Rooms']);
	await page.keyboard.press('Enter');
	await expect(button(page, 'All resources')).toBeFocused();
	await expect(listOf(page, 'Pinned')).toHaveCount(0);
});

test('two pins with one title show one name beside the icon under the mouse', async ({ page }) => {
	const twins = ['Repairs/list/DueThisWeek', 'Cleanings/list/CleaningsDue', 'Rooms'];
	await page.addInitScript((pins) => {
		localStorage.setItem('house-twins', '');
		localStorage.setItem('house', JSON.stringify({ 1: pins }));
	}, twins);
	await openHouse(page);
	await expectPins(page, ['Due this week', 'Due this week', 'Rooms']);
	await button(page, 'Toggle sidebar').click();
	await expect.poll(async () => (await page.locator('#sidebar').boundingBox())?.width).toBe(48);
	await listOf(page, 'Pinned').getByRole('link').nth(1).hover();
	await expect(page.locator('[data-slot=tooltip-content]')).toHaveText(['Due this week']);
});

test('Enter that ends a composition opens nothing', async ({ page, browserName }) => {
	test.skip(browserName !== 'chromium', 'only Chromium lets a test compose');
	await openHouse(page);
	await button(page, 'All resources').click();
	await expect(field(page)).toBeFocused();
	const keys = await page.context().newCDPSession(page);
	await keys.send('Input.imeSetComposition', { text: 'vou', selectionStart: 3, selectionEnd: 3 });
	await expect(panel(page).getByRole('link')).toHaveCount(1);
	await page.keyboard.press('Enter');
	await expect(heading(page, 'Rooms')).toBeVisible();
	await expect(panel(page)).toBeVisible();
	await field(page).fill('vou');
	await page.keyboard.press('Enter');
	await expect(heading(page, 'Vouchers')).toBeVisible();
});

test('the narrowed sidebar has the icons of the own list, and "All resources" opens beside it', async ({
	page
}) => {
	await openHouse(page);
	await button(page, 'Toggle sidebar').click();
	await expect.poll(async () => (await page.locator('#sidebar').boundingBox())?.width).toBe(48);
	await expectPins(page, FIRST);
	await button(page, 'All resources').click();
	await expect.poll(async () => (await panel(page).boundingBox())?.x).toBe(48);
	await panel(page).getByRole('link', { name: 'Vouchers' }).click();
	await expect(heading(page, 'Vouchers')).toBeVisible();
	await expect(listOf(page, 'Recent').getByRole('link')).toHaveText(['Vouchers']);
});

test.describe('on a phone', () => {
	test.use(PHONE);

	const openDrawer = async (page: Page) => {
		await openHouse(page);
		await button(page, 'Open sidebar').tap();
		await expectPins(page, FIRST);
	};

	test.describe('in a low window', () => {
		test.use({ viewport: { width: 390, height: 400 } });

		test('a finger drags a pin by its handle, and scrolls the menu beside it', async ({
			page,
			browserName
		}) => {
			await openDrawer(page);
			await button(page, 'Arrange the pins').tap();
			await expect(handle(page, 'Rooms')).toBeVisible();
			if (browserName === 'chromium') {
				const menu = page.getByRole('dialog', { name: 'Sidebar' }).getByRole('navigation');
				const { x, y } = await middleOf(page, 'Repairs');
				const finger = await fingerOn(page, browserName, x + 90, y);
				for (const by of [20, 60, 120]) await finger.move(y - by);
				await finger.end();
				await expect.poll(() => menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(40);
				await expectOrder(page, FIRST);
				await menu.evaluate((element) => element.scrollTo(0, 0));
			}
			const { x, y } = await middleOf(page, 'Rooms');
			const to = await middleOf(page, 'Bookings');
			const finger = await fingerOn(page, browserName, x, y);
			for (const part of [0.1, 0.4, 0.7, 1]) await finger.move(y + (to.y + 4 - y) * part);
			await finger.end();
			await expectOrder(page, ['Bookings', 'Rooms', 'Repairs', 'People', 'Parcels']);
		});

		test('the ring of "All resources" is whole after the menu has scrolled', async ({ page }) => {
			await openDrawer(page);
			const menu = page.getByRole('dialog', { name: 'Sidebar' }).getByRole('navigation');
			const opener = button(page, 'All resources');
			const room = async () =>
				((await opener.boundingBox())?.y ?? 0) - ((await menu.boundingBox())?.y ?? 0);
			await button(page, 'Arrange the pins').focus();
			await menu.evaluate((element) => element.scrollTo(0, 20));
			expect(await room()).toBeLessThan(0);
			await tabTo(opener);
			await expect.poll(room).toBeGreaterThanOrEqual(2);
		});
	});

	test('a tap on a handle and a tap on another place move a pin', async ({ page }) => {
		await openDrawer(page);
		await button(page, 'Arrange the pins').tap();
		await handle(page, 'Rooms').tap();
		await handle(page, 'Repairs').tap();
		await expectOrder(page, ['Bookings', 'Repairs', 'Rooms', 'People', 'Parcels']);
	});

	test('the pins are asked for while the drawer is open alone', async ({ page }) => {
		const questions = () => page.evaluate(() => Reflect.get(window, 'questions')());
		const askedInThreeTurns = async () => {
			const before = await questions();
			for (let turn = 0; turn < 3; turn += 1) {
				await page.waitForTimeout(300);
				await page.clock.runFor(31_000);
			}
			await page.waitForTimeout(300);
			return (await questions()) - before;
		};
		await page.clock.install();
		await openDrawer(page);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(await askedInThreeTurns()).toBeLessThan(2);
		const closed = await questions();
		await button(page, 'Open sidebar').tap();
		await expectPins(page, FIRST);
		await expect.poll(questions).toBeGreaterThan(closed);
		expect(await askedInThreeTurns()).toBeGreaterThan(1);
	});

	test('"All resources" fills the drawer, pins with a tap, and goes back to the menu', async ({
		page
	}) => {
		await openDrawer(page);
		await button(page, 'All resources').tap();
		await field(page).fill('pin');
		await button(page, 'Pin Door codes').tap();
		await expect(button(page, 'Pin Door codes')).toHaveAttribute('aria-pressed', 'true');
		await button(page, 'Back to the menu').tap();
		await expect(panel(page)).toHaveCount(0);
		await expectPins(page, [...FIRST, 'Door codes']);
		await button(page, 'All resources').tap();
		await panel(page).getByRole('link', { name: 'Vouchers' }).tap();
		await expect(heading(page, 'Vouchers')).toBeVisible();
		await expect(page.getByRole('dialog')).toHaveCount(0);
	});
});

test('the panel loads when it opens, and the sorted list when a person arranges the pins', async ({
	page
}) => {
	const code = codeOf(page);
	await openHouse(page);
	await expectPins(page, FIRST);
	expect(await code()).toEqual({ menu: true, panel: false, sorting: false });
	await button(page, 'All resources').click();
	await expect(field(page)).toBeFocused();
	expect(await code()).toEqual({ menu: true, panel: true, sorting: false });
	await page.keyboard.press('Escape');
	await arrange(page);
	expect(await code()).toEqual({ menu: true, panel: true, sorting: true });
});

test('a list in a small panel loads nothing of the own list', async ({ page, few }) => {
	const code = codeOf(page);
	const { settled } = await open(page, few);
	await settled();
	expect(await code()).toEqual({ menu: false, panel: false, sorting: false });
});

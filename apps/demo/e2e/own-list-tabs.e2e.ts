import { expect, type BrowserContext, type Page } from '@playwright/test';
import { set, test } from './demo.ts';
import {
	button,
	expectPins,
	field,
	filmPins,
	FIRST,
	lateStorage,
	listOf,
	openHouse,
	panel,
	releaseStorage,
	seenPins,
	stallStorage
} from './house-menu.ts';

const hold = (page: Page, what: 'steps' | 'receipts' | 'answers') =>
	page.evaluate((what) => sessionStorage.setItem('house-holds', what), what);
const release = (page: Page) => page.evaluate(() => sessionStorage.removeItem('house-holds'));
const onServer = (page: Page, person = '1') =>
	page.evaluate(
		(person) => JSON.parse(localStorage.getItem('house') ?? '{}')[person] ?? null,
		person
	);
const expectServer = (page: Page, pins: readonly string[]) =>
	expect.poll(() => onServer(page)).toEqual(pins);
const press = async (page: Page, name: string) => {
	if ((await panel(page).count()) === 0) await button(page, 'All resources').click();
	await field(page).fill(name);
	await button(page, `Pin ${name}`).click();
};
const twoTabs = async (page: Page, context: BrowserContext) => {
	await openHouse(page);
	await expectPins(page, FIRST);
	const other = await context.newPage();
	await lateStorage(other);
	await openHouse(other);
	await expectPins(other, FIRST);
	return other;
};

test('a second tab holds a pin that the first one is still sending', async ({ page, context }) => {
	await openHouse(page);
	await expectPins(page, FIRST);
	await button(page, 'All resources').click();
	await field(page).fill('keys');
	await page.evaluate(() => localStorage.setItem('house-delay', '2500'));
	await button(page, 'Pin Keys').click();
	const pins = [...FIRST, 'Keys'];
	await expectPins(page, pins);
	const other = await context.newPage();
	await filmPins(other);
	await openHouse(other);
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('house') ?? ''))
		.toContain('Keys');
	await other.waitForTimeout(3000);
	expect(await seenPins(other)).toEqual([pins.join()]);
	await expectPins(page, pins);
});

test('the first pins stay when the tab with the first change closes on the way', async ({
	page,
	context
}) => {
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await press(page, 'Keys');
	await expectPins(other, [...FIRST, 'Keys']);
	await page.close();
	await press(other, 'Vouchers');
	await expectServer(other, [...FIRST, 'Vouchers']);
	await expectPins(other, [...FIRST, 'Vouchers', 'Keys']);
	await other.reload();
	await expectServer(other, [...FIRST, 'Vouchers', 'Keys']);
	await expectPins(other, [...FIRST, 'Vouchers', 'Keys']);
});

test('two tabs change the first pins, and the first change arrives last', async ({
	page,
	context
}) => {
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await press(page, 'Rooms');
	await expectPins(other, FIRST.slice(1));
	await press(other, 'Vouchers');
	await expectServer(other, [...FIRST, 'Vouchers']);
	await release(page);
	const pins = [...FIRST.slice(1), 'Vouchers'];
	await expectServer(other, pins);
	for (const tab of [page, other]) await expectPins(tab, pins);
});

for (const [stands, what] of [
	['before the server has it', 'steps'],
	['after the server has it', 'receipts']
] as const)
	test(`a pin that a person takes out in a second tab stays out, its first tab closed ${stands}`, async ({
		page,
		context
	}) => {
		const other = await twoTabs(page, context);
		await hold(page, what);
		await press(page, 'Keys');
		await expectPins(other, [...FIRST, 'Keys']);
		if (what === 'receipts') await expectServer(other, [...FIRST, 'Keys']);
		await page.close();
		await press(other, 'Keys');
		await expectServer(other, FIRST);
		await expectPins(other, FIRST);
		await other.reload();
		await expectPins(other, FIRST);
		await other.waitForTimeout(500);
		expect(await onServer(other)).toEqual(FIRST);
	});

test('a pin that a person takes out in a second tab stays out when the first one goes on', async ({
	page,
	context
}) => {
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await press(page, 'Keys');
	await expectPins(other, [...FIRST, 'Keys']);
	await press(other, 'Keys');
	await expectServer(other, FIRST);
	await release(page);
	await page.waitForTimeout(500);
	expect(await onServer(other)).toEqual(FIRST);
	for (const tab of [page, other]) await expectPins(tab, FIRST);
});

for (const [stands, what] of [
	['before the server has it', 'steps'],
	['after the server has it', 'receipts']
] as const)
	test(`an open tab sends the change of a tab that closed ${stands} after a minute`, async ({
		page,
		context
	}) => {
		await context.clock.install();
		const other = await twoTabs(page, context);
		await hold(page, what);
		await press(page, 'Keys');
		await expectPins(other, [...FIRST, 'Keys']);
		if (what === 'receipts') await expectServer(other, [...FIRST, 'Keys']);
		await page.close();
		await other.clock.runFor(31_000);
		await expectPins(other, [...FIRST, 'Keys']);
		if (what === 'steps') expect(await onServer(other)).toBeNull();
		await other.clock.runFor(31_000);
		await expectServer(other, [...FIRST, 'Keys']);
		await other.clock.runFor(31_000);
		await expectPins(other, [...FIRST, 'Keys']);
		await expect(other.locator('#sidebar').getByRole('alert')).toHaveCount(0);
	});

test('a tab that reloads keeps the pin of a closed one that the server has, without a message', async ({
	page,
	context
}) => {
	await context.clock.install();
	const other = await twoTabs(page, context);
	const pins = [...FIRST, 'Keys'];
	const stored = () =>
		other.evaluate(() => ({
			list: JSON.parse(localStorage.getItem('admin/1/pins') ?? '{}').list,
			unsent: Object.keys(localStorage).filter((key) => key.startsWith('admin/1/unsent.')).length
		}));
	await hold(page, 'receipts');
	await press(page, 'Keys');
	await expectPins(other, pins);
	await expectServer(other, pins);
	await page.close();
	await other.clock.runFor(31_000);
	await expect.poll(stored).toEqual({ list: pins, unsent: 1 });
	await other.reload();
	await other.clock.runFor(1000);
	await expect.poll(stored).toEqual({ list: pins, unsent: 0 });
	await expectPins(other, pins);
	await expect(other.locator('#sidebar').getByRole('alert')).toHaveCount(0);
});

test('each open tab tells that a change got lost, until the person goes on there or closes it', async ({
	page,
	context
}) => {
	const lost = 'The server did not confirm a change to your pins. The menu shows what it has.';
	const told = (tab: Page) => tab.locator('#sidebar').getByRole('alert');
	await context.clock.install();
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await press(page, 'Keys');
	await expectPins(other, [...FIRST, 'Keys']);
	for (let second = 0; second < 32; second += 1) await context.clock.runFor(1000);
	for (const tab of [page, other]) {
		await expectPins(tab, FIRST);
		await expect(told(tab)).toHaveText(lost);
	}
	await expect(panel(page)).toContainText(lost);
	await press(other, 'Vouchers');
	await expect(told(other)).toHaveCount(0);
	await expectServer(other, [...FIRST, 'Vouchers']);
	await expect(told(page)).toHaveText(lost);
	const later = await context.newPage();
	await openHouse(later);
	await expectPins(later, [...FIRST, 'Vouchers']);
	await expect(told(later)).toHaveCount(0);
	await button(page, 'Close').click();
	await button(page, 'Close the message').click();
	await expect(told(page)).toHaveCount(0);
	await expect(button(page, 'All resources')).toBeFocused();
});

test('a message that a person closed stays closed when a tab writes that has not heard of it', async ({
	page,
	context
}) => {
	const told = page.locator('#sidebar').getByRole('alert');
	await context.clock.install();
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await press(page, 'Keys');
	await button(page, 'Close').click();
	for (let second = 0; second < 32; second += 1) await context.clock.runFor(1000);
	await expect(told).toHaveCount(1);
	await stallStorage(other);
	await button(page, 'Close the message').click();
	await expect(told).toHaveCount(0);
	await press(other, 'Vouchers');
	await expectPins(page, [...FIRST, 'Vouchers']);
	await releaseStorage(other);
	await page.waitForTimeout(500);
	await expect(told).toHaveCount(0);
});

test('two tabs keep both pins when the second one has not heard of the first', async ({
	page,
	context
}) => {
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await stallStorage(other);
	await press(page, 'Keys');
	await press(other, 'Vouchers');
	await expectServer(other, [...FIRST, 'Vouchers']);
	await releaseStorage(other);
	const pins = [...FIRST, 'Vouchers', 'Keys'];
	for (const tab of [page, other]) await expectPins(tab, pins);
	await release(page);
	await expectServer(page, pins);
	for (const tab of [page, other]) await expectPins(tab, pins);
});

test('a tab that has not heard of a pin takes it out of no tab with the answer from before', async ({
	page,
	context
}) => {
	await openHouse(page);
	await expectPins(page, FIRST);
	const other = await context.newPage();
	await lateStorage(other);
	await other.addInitScript(() => sessionStorage.setItem('house-holds', 'answers'));
	await openHouse(other);
	await expect
		.poll(() => other.evaluate(() => Reflect.get(window, 'questions')()))
		.toBeGreaterThan(0);
	await stallStorage(other);
	await press(page, 'Keys');
	const pins = [...FIRST, 'Keys'];
	await expectServer(page, pins);
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('admin/1/pins') ?? ''))
		.toContain('Keys');
	await release(other);
	await page.waitForTimeout(500);
	expect(await listOf(page, 'Pinned').getByRole('link').allTextContents()).toEqual(pins);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a pin of a closed tab that a person takes out in the drawer stays out', async ({
		page,
		context
	}) => {
		await context.clock.install();
		await openHouse(page);
		await button(page, 'Open sidebar').tap();
		await expectPins(page, FIRST);
		const other = await context.newPage();
		await openHouse(other);
		await expect(other.locator('[aria-label=Pinned] a')).toHaveText(FIRST);
		await hold(page, 'steps');
		await press(page, 'Keys');
		await button(other, 'Open sidebar').tap();
		await expectPins(other, [...FIRST, 'Keys']);
		await page.close();
		await press(other, 'Keys');
		await expectServer(other, FIRST);
		await button(other, 'Back to the menu').tap();
		await expectPins(other, FIRST);
		await other.clock.runFor(65_000);
		await expectPins(other, FIRST);
		expect(await onServer(other)).toEqual(FIRST);
	});
});

test('an answer from before a pin takes it out of no tab', async ({ page, context }) => {
	await openHouse(page);
	await expectPins(page, FIRST);
	const other = await context.newPage();
	await other.addInitScript(() => sessionStorage.setItem('house-holds', 'answers'));
	await filmPins(other);
	await openHouse(other);
	await expect
		.poll(() => other.evaluate(() => Reflect.get(window, 'questions')()))
		.toBeGreaterThan(0);
	await press(page, 'Keys');
	const pins = [...FIRST, 'Keys'];
	await expectServer(page, pins);
	await page.evaluate(() => {
		const seen = new Set<string>();
		const look = () => {
			const names = [...document.querySelectorAll('[aria-label=Pinned] a')];
			seen.add(names.map((name) => name.textContent).join());
			requestAnimationFrame(look);
		};
		look();
		Object.assign(window, { seenPins: () => [...seen] });
	});
	await release(other);
	await expectPins(other, pins);
	await page.waitForTimeout(500);
	expect(await seenPins(page)).toEqual([pins.join()]);
	expect((await seenPins(other)).at(-1)).toBe(pins.join());
});

test('a change waits for its person while another one is signed in', async ({ page, context }) => {
	const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
	const signIn = async (tab: Page, id: string) => {
		await tab.getByRole('combobox', { name: 'Person' }).click();
		await tab.getByRole('option', { name: nameOf(id), exact: true }).click();
		await button(tab, `Sign in as ${nameOf(id)}`).click();
	};
	const signOut = async (tab: Page) => {
		await tab.locator('#sidebar').getByRole('button').last().click();
		await tab.getByRole('menuitem', { name: 'Sign out' }).click();
	};
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await press(page, 'Keys');
	await expectPins(other, [...FIRST, 'Keys']);
	await signOut(other);
	await signIn(other, '10');
	const seen = FIRST.filter((name) => name !== 'People');
	await expectPins(other, seen);
	await page.close();
	await press(other, 'Vouchers');
	await expect.poll(() => onServer(other, '10')).toEqual([...seen, 'Vouchers']);
	expect(await onServer(other, '1')).toBeNull();
	await button(other, 'Close').click();
	await signOut(other);
	await signIn(other, '1');
	await expectPins(other, [...FIRST, 'Keys']);
	await expectServer(other, [...FIRST, 'Keys']);
	expect(await onServer(other, '10')).toEqual([...seen, 'Vouchers']);
});

test('two tabs keep both pins when the browser has no room left to store them', async ({
	page,
	context
}) => {
	await context.clock.install();
	await context.addInitScript(() => {
		const ofPerson = /(^|\/)1\//;
		const store = Storage.prototype.setItem;
		Object.assign(Storage.prototype, {
			setItem(this: Storage, ...entry: [string, string]) {
				if (ofPerson.test(entry[0])) throw new DOMException('No room', 'QuotaExceededError');
				store.apply(this, entry);
			}
		});
	});
	const other = await twoTabs(page, context);
	await press(page, 'Keys');
	await expectServer(page, [...FIRST, 'Keys']);
	await press(other, 'Vouchers');
	const pins = [...FIRST, 'Keys', 'Vouchers'];
	await expectServer(other, pins);
	await context.clock.runFor(31_000);
	for (const tab of [page, other]) await expectPins(tab, pins);
});

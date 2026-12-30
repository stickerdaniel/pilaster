import { expect, type BrowserContext, type Page } from '@playwright/test';
import { set, test } from './demo.ts';
import {
	button,
	expectPins,
	field,
	filmPins,
	FIRST,
	openHouse,
	panel,
	seenPins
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

test('an open tab sends the change of a closed one after a minute', async ({ page, context }) => {
	await context.clock.install();
	const other = await twoTabs(page, context);
	await hold(page, 'steps');
	await press(page, 'Keys');
	await expectPins(other, [...FIRST, 'Keys']);
	await page.close();
	await other.clock.runFor(31_000);
	await expectPins(other, [...FIRST, 'Keys']);
	expect(await onServer(other)).toBeNull();
	await other.clock.runFor(31_000);
	await expectServer(other, [...FIRST, 'Keys']);
	await expectPins(other, [...FIRST, 'Keys']);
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

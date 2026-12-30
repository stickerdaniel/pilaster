import { expect, type Page } from '@playwright/test';
import type { Booking } from '../src/booking.ts';
import { firstFocus, holdTasks, open, set, test, write } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const requested = few.bookings.find(({ status }) => status === 'requested') as Booking;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const surface = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const reason = (page: Page) => page.getByLabel('Reason');
const lengthOf = (page: Page) => page.evaluate(() => history.length);

const LIST = '/bookings';
const RECORD = `/bookings/${requested.id}`;
const NEW = { name: 'New booking', at: `${LIST}/new` };
const EDIT = { name: `Edit ${requested.code}`, at: `${RECORD}/edit` };

const holdJumps = async (page: Page) => {
	await page.addInitScript(() => {
		const jump = history.go.bind(history);
		let held: number[] | undefined;
		history.go = (delta = 0) => void (held ? held.push(delta) : jump(delta));
		Object.assign(window, {
			holdJumps: () => (held = []),
			hasJump: () => held !== undefined && held.length > 0,
			releaseJumps: () => {
				const arrived = new Promise((arrive) =>
					addEventListener('popstate', arrive, { once: true })
				);
				for (const delta of held ?? []) jump(delta);
				held = undefined;
				return arrived;
			}
		});
	});
	return {
		hold: () => page.evaluate(() => void Reflect.get(window, 'holdJumps')()),
		caught: () => page.waitForFunction(() => Reflect.get(window, 'hasJump')()),
		release: () => page.evaluate(async () => void (await Reflect.get(window, 'releaseJumps')()))
	};
};

const openNew = (page: Page) => button(page, 'New booking').click();
const openEdit = (page: Page) => button(page, 'Edit').click();
const editInList = async (page: Page) => {
	await button(page, `Actions for ${requested.code}`).click();
	await page.getByRole('menuitem', { name: 'Edit' }).click();
};

const AGAIN = [
	{ way: 'New', from: LIST, first: openNew, press: openNew, form: NEW },
	{ way: 'Edit', from: RECORD, first: openEdit, press: openEdit, form: EDIT },
	{ way: 'Edit of a row after New', from: LIST, first: openNew, press: editInList, form: EDIT }
];

for (const { way, from, first, press, form } of AGAIN)
	test(`${way}: a form that a person asks for while the browser still goes back stays open`, async ({
		page,
		full
	}) => {
		const jumps = await holdJumps(page);
		await open(page, full, { path: from });
		await first(page);
		await firstFocus(page);
		const entries = await lengthOf(page);
		await jumps.hold();
		await page.keyboard.press('Escape');
		await jumps.caught();
		await press(page);
		await jumps.release();
		await expect(page).toHaveURL(new RegExp(`${form.at}$`));
		await write(reason(page), 'Quarterly review');
		expect(await lengthOf(page)).toBe(entries);

		await page.goBack();
		await button(page, 'Keep editing').click();
		await expect(reason(page)).toHaveValue('Quarterly review');
		await expect(page).toHaveURL(new RegExp(`${form.at}$`));
		await page.goBack();
		await button(page, 'Discard').click();
		await expect(surface(page, form.name)).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`${from}$`));
		await page.goForward();
		await firstFocus(page);
		await expect(surface(page, form.name)).toBeVisible();
		await expect(page).toHaveURL(new RegExp(`${form.at}$`));
	});

test('an action that a person asks for while the browser still goes back stays open', async ({
	page,
	full
}) => {
	const jumps = await holdJumps(page);
	await open(page, full, { path: LIST });
	await page.getByRole('link', { name: requested.code, exact: true }).click();
	await openEdit(page);
	await firstFocus(page);
	await jumps.hold();
	await page.keyboard.press('Escape');
	await jumps.caught();
	await button(page, 'Decline').click();
	await jumps.release();
	await expect(page).toHaveURL(new RegExp(`${RECORD}$`));
	await write(reason(page), 'The heating is broken.');
	await page.goBack();
	await button(page, 'Keep editing').click();
	await expect(reason(page)).toHaveValue('The heating is broken.');
	await expect(page).toHaveURL(new RegExp(`${RECORD}$`));
	await page.goBack();
	await button(page, 'Discard').click();
	await expect(surface(page, /./)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`${LIST}$`));
});

const CLOSING = '[role=dialog][data-ending-style]';

test('a person saves two forms in a row and returns to the list, without a finished form behind it', async ({
	page,
	start
}) => {
	const tasks = await holdTasks(page, CLOSING);
	await open(page, await start(few), { path: '/rooms' });
	await page.getByRole('link', { name: 'Bookings' }).first().click();
	await editInList(page);
	await write(reason(page), 'Quarterly review');
	const entries = await lengthOf(page);
	await button(page, 'Save').click();
	await expect(page.locator(CLOSING)).toHaveCount(1);
	await button(page, 'New booking').press('Enter');
	await tasks.release();
	await expect(surface(page, NEW.name)).toBeVisible();
	await firstFocus(page);
	expect(await lengthOf(page)).toBe(entries);
	await page.keyboard.press('Escape');
	await expect(surface(page, /./)).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`${LIST}$`));
	await page.goBack();
	await expect(page).toHaveURL(/\/rooms$/);
});

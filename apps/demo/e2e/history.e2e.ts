import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [first, second] = few.bookings;
const [room] = set.rooms;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const forms = (page: Page) => page.getByRole('dialog', { name: /^(New|Edit) / });
const reason = (page: Page) => page.getByLabel('Reason');
const sidebar = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name, exact: true });
const jump = (page: Page, steps: number) => page.evaluate((by) => history.go(by), steps);

const editFromList = async (page: Page, name: string) => {
	await page.getByRole('link', { name, exact: true }).click();
	await expect(heading(page)).toHaveText(name);
	await button(page, 'Edit').click();
	await expect(forms(page)).toHaveAccessibleName(`Edit ${name}`);
};

test('a jump from one edit form to another opens the form of the address and saves there', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo);
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await editFromList(page, second?.code ?? '');
	await jump(page, -3);
	await expect(page).toHaveURL(new RegExp(`/bookings/${first?.id}/edit$`));
	await expect(heading(page)).toHaveText(first?.code ?? '');
	await expect(forms(page)).toHaveAccessibleName(`Edit ${first?.code}`);
	await expect(reason(page)).toHaveValue(first?.reason ?? '');
	await reason(page).fill('Meant for the first');
	await button(page, 'Save').click();
	await expect(page.getByText(`${first?.code} saved`)).toBeVisible();
	const saved = await Effect.runPromise(
		Effect.forEach([first, second], (booking) =>
			demo.client.BookingRecord({ bookingId: booking?.id ?? '' })
		)
	);
	expect(saved.map((booking) => booking?.reason)).toEqual(['Meant for the first', second?.reason]);
});

test('a jump asks before typed text is lost, in the first form and in the next', async ({
	page,
	start
}) => {
	await open(page, await start(few));
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await editFromList(page, second?.code ?? '');
	await reason(page).fill('First text');
	await jump(page, -3);
	await button(page, 'Discard').click();
	await expect(forms(page)).toHaveAccessibleName(`Edit ${first?.code}`);
	await expect(reason(page)).toHaveValue(first?.reason ?? '');
	await reason(page).fill('Second text');
	await page.goBack();
	await expect(page.getByRole('alertdialog')).toBeVisible();
	await button(page, 'Keep editing').click();
	await expect(reason(page)).toHaveValue('Second text');
});

test('a jump from the form of a room to the one of a booking changes the booking', async ({
	page,
	start
}) => {
	await open(page, await start(few));
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Rooms').click();
	await editFromList(page, room?.name ?? '');
	await jump(page, -3);
	await expect(forms(page)).toHaveAccessibleName(`Edit ${first?.code}`);
	await expect(reason(page)).toHaveValue(first?.reason ?? '');
	await expect(page.getByLabel('Capacity')).toHaveCount(0);
});

test('a reload opens no form on an answer from before the right was gone', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { person: '4' });
	await button(page, 'New booking').click();
	await expect(forms(page)).toBeVisible();
	await sidebar(page, 'Bookings').evaluate((link: HTMLElement) => link.click());
	await expect(forms(page)).toHaveCount(0);
	await page.goBack();
	await expect(forms(page)).toBeVisible();
	await Effect.runPromise(demo.makeMember('4'));
	await page.reload();
	await expect(page).toHaveURL(/\/bookings$/);
	await expect(button(page, 'New booking')).toHaveCount(0);
	await expect(forms(page)).toHaveCount(0);
});

test('a reload opens no form for a booking that is gone, and one for a booking that is there', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo);
	await editFromList(page, second?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await expect(heading(page)).toHaveText('Bookings');
	await page.goBack();
	await expect(forms(page)).toBeVisible();
	await page.reload();
	await expect(forms(page)).toHaveAccessibleName(`Edit ${second?.code}`);
	const { id: bookingId = '', roomId = '' } = second ?? {};
	await Effect.runPromise(demo.client.RemoveBooking({ bookingId, roomId }));
	await page.reload();
	await expect(page.getByText('Removed', { exact: true }).first()).toBeVisible();
	await expect(forms(page)).toHaveCount(0);
});

test('an entry of the history stores the rows of its page and none of the next', async ({
	page,
	start
}) => {
	await open(page, await start(set));
	const [shown, ahead] = [set.bookings[0]?.code ?? '', set.bookings[25]?.code ?? ''];
	await page.getByRole('link', { name: shown, exact: true }).click();
	await expect(heading(page)).toHaveText(shown);
	await page.goBack();
	await expect(page.getByRole('link', { name: shown, exact: true })).toBeVisible();
	const stored = await page.evaluate(() => JSON.stringify(history.state));
	expect(stored).toContain(`"${shown}"`);
	expect(stored).not.toContain(`"${ahead}"`);
});

test('after a sign-out the browser stores nothing of the person', async ({ page, start }) => {
	const stored = () =>
		page.evaluate(() =>
			JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href])
		);
	await open(page, await start(few), { path: '/bookings?search=ashdown' });
	await expect(page.locator('tbody a').first()).toHaveText(first?.code ?? '');
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await expect(heading(page)).toHaveText('Bookings');
	await page.waitForTimeout(1500);
	expect(await stored()).toContain('ashdown');
	await page.goBack();
	expect(await stored()).toContain(first?.code);
	await page.goForward();
	await page.getByRole('link', { name: 'Sign out' }).click();
	const signIn = page.getByRole('alertdialog', { name: 'Sign in' });
	const index = () => page.evaluate(() => history.state['effect/ui'].index);
	await expect(signIn.getByRole('combobox', { name: 'Person' })).toBeFocused();
	await expect(page).toHaveURL(/\/bookings$/);
	await expect.poll(index).toBe(4);
	await page.reload();
	await expect(signIn).toBeVisible();
	const entries = [await stored()];
	for (const left of [3, 2, 1, 0]) {
		await page.goBack();
		await expect.poll(index).toBe(left);
		await expect(signIn).toBeVisible();
		entries.push(await stored());
	}
	for (const entry of entries) {
		const [local, session, state, href] = JSON.parse(entry);
		expect([local, state['effect/ui'].snapshot ?? {}]).toEqual([{}, {}]);
		expect(Object.keys(session)).toEqual(['opened']);
		expect(new URL(href).search).toBe('');
	}
	expect(entries.map((entry) => JSON.parse(entry)[2]['effect/ui'].index)).toEqual([4, 3, 2, 1, 0]);
});

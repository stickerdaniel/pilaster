import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import type { Booking } from '../src/booking.ts';
import { signedInAs } from '../src/testing/signed-in.ts';
import { type Demo, open, returnToTab, set, signOut, test, write } from './demo.ts';
import { stall } from './stall.ts';

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 1024, height: 800 };
const DESKTOP = { width: 1440, height: 900 };

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const target = few.bookings[0] as Booking;
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const signIn = (page: Page) => page.getByRole('alertdialog', { name: 'Your session has ended' });
const reason = (page: Page) => page.getByLabel('Reason');
const form = (page: Page) => page.getByRole('dialog', { name: /^(New booking|Edit BK-)/ });

for (const [shape, viewport] of [
	['docked panel', DESKTOP],
	['side panel', TABLET],
	['bottom sheet', PHONE]
] as const)
	test(`the sign-in stands over the ${shape} and gives the focus back to the typed input`, async ({
		page,
		start
	}) => {
		const demo = await start(few);
		await page.setViewportSize(viewport);
		await open(page, demo, { path: `/bookings/${target.id}/edit`, person: '4' });
		await expect(page.getByText('No unsaved changes')).toBeVisible();
		await write(reason(page), 'Pitch rehearsal');
		await reason(page).press('ArrowLeft');
		await Effect.runPromise(demo.endSessionsOf('4'));
		await returnToTab(page);
		await expect(signIn(page)).toBeInViewport({ ratio: 1 });
		await expect(button(page, `Sign in as ${nameOf('4')}`)).toBeFocused();
		await page.keyboard.press('Escape');
		await page.mouse.click(5, 5);
		await expect(signIn(page)).toBeVisible();
		await expect(page.getByText('Discard what you typed?')).toHaveCount(0);

		await button(page, `Sign in as ${nameOf('4')}`).click();
		await expect(signIn(page)).toHaveCount(0);
		await expect(reason(page)).toBeFocused();
		await page.keyboard.type('s');
		await expect(reason(page)).toHaveValue('Pitch rehearsasl');
		await button(page, 'Save').click();
		await expect(form(page)).toHaveCount(0);
		await expect(page.getByText(`${target.code} saved`)).toBeVisible();
	});

test('a suggested end still follows the start after a new sign-in', async ({ page, start }) => {
	const demo = await start(few);
	await open(page, demo, { path: '/bookings/new', person: '4' });
	const [from, to] = [form(page).getByLabel('Start'), form(page).getByLabel('End')];
	await from.fill('2027-01-05T09:00');
	await expect(to).toHaveValue('2027-01-05T10:00');
	await Effect.runPromise(demo.endSessionsOf('4'));
	await returnToTab(page);
	await button(page, `Sign in as ${nameOf('4')}`).click();
	await expect(signIn(page)).toHaveCount(0);
	await from.fill('2027-01-05T11:00');
	await expect(to).toHaveValue('2027-01-05T12:00');
});

test('a reload and Back show the second person of a tab nothing of the first', async ({
	page,
	start
}) => {
	const some = { ...set, bookings: set.bookings.slice(0, 200) };
	const codesOf = (person: string) =>
		some.bookings.filter(({ personId }) => personId === person).map(({ code }) => code);
	await open(page, await start(some), { person: '6' });
	const codes = page.locator('tbody tr td:first-child');
	await expect(codes).toHaveText(codesOf('6'));
	await expect(button(page, 'New booking')).toHaveCount(0);
	await page.getByRole('link', { name: codesOf('6')[0], exact: true }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(codesOf('6')[0] ?? '');
	await page.getByRole('link', { name: 'Bookings' }).first().click();
	await expect(codes).toHaveText(codesOf('6'));

	await signOut(page);
	const first = page.getByRole('alertdialog', { name: 'Sign in' });
	await expect(first).toBeVisible();
	await expect(codes).toHaveCount(0);
	await expect(first.getByRole('combobox', { name: 'Person' })).toBeFocused();
	await first.getByRole('combobox', { name: 'Person' }).click();
	await page.getByRole('option', { name: nameOf('9') }).click();
	await page.evaluate((foreign) => {
		const seen: string[] = [];
		Object.assign(window, { seen });
		new MutationObserver(() => {
			const text = document.body.innerText;
			seen.push(...foreign.filter((code) => new RegExp(`${code}(?!\\d)`).test(text)));
		}).observe(document.body, { childList: true, subtree: true, characterData: true });
	}, codesOf('6'));
	await button(page, `Sign in as ${nameOf('9')}`).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
	await page.getByRole('link', { name: /^Bookings( \S+ waiting)?$/ }).click();
	await expect(codes).toHaveText(codesOf('9'));
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
	await page.goBack();
	await expect(codes).toHaveText(codesOf('9'));
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Booking not found');
	await page.goBack();
	await expect(codes).toHaveText(codesOf('9'));
	expect(await page.evaluate(() => Reflect.get(window, 'seen'))).toEqual([]);

	await page.reload();
	await expect(codes).toHaveText(codesOf('9'));
});

test('a page that comes back shows the person who is signed in by now', async ({ page, start }) => {
	const codesOf = (person: string) =>
		few.bookings.filter(({ personId }) => personId === person).map(({ code }) => code);
	await open(page, await start(few), { person: '4' });
	const codes = page.locator('tbody tr td:first-child');
	await expect(codes).toHaveCount(8);
	await page.evaluate(() => localStorage.removeItem('admin/session'));
	await returnToTab(page);
	await expect(page.getByRole('alertdialog', { name: 'Sign in' })).toBeVisible();
	await expect(codes).toHaveCount(0);
	await page.evaluate((session) => localStorage.setItem('admin/session', session), signedInAs('9'));
	await returnToTab(page);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
	await page.getByRole('link', { name: /^Bookings( \S+ waiting)?$/ }).click();
	await expect(codes).toHaveText(codesOf('9'));
	await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('a role withdrawn meanwhile leaves the typed input in the form after a return to the tab', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: '/bookings/new', person: '4' });
	await expect(page.getByRole('combobox', { name: 'Room', exact: true })).toBeVisible();
	await write(reason(page), 'Pitch rehearsal');
	await Effect.runPromise(demo.makeMember('4'));
	await returnToTab(page);
	await expect(page.locator('tbody tr')).toHaveCount(1);
	await expect(reason(page)).toHaveValue('Pitch rehearsal');
	await expect(page).toHaveURL(/\/bookings\/new$/);
	await expect(page.getByText('You cannot create a booking')).toBeVisible();
	await page.getByRole('button', { name: 'Close' }).last().click();
	await button(page, 'Discard').click();
	await expect(form(page)).toHaveCount(0);
	await expect(page).toHaveURL(/\/bookings$/);
	await expect(button(page, 'New booking')).toHaveCount(0);
});

const some = { ...set, bookings: set.bookings.slice(0, 200) };
const own = some.bookings.find(
	({ personId, status }) => Number(personId) % 3 === 0 && status === 'requested'
) as Booking;

const giveAway = ({ client }: Demo) =>
	Effect.runPromise(
		client.ChangeBooking({
			bookingId: own.id,
			roomId: own.roomId,
			revision: 1,
			changes: {
				personId: '1',
				teamId: set.persons.find(({ id }) => id === '1')?.teamIds[0] ?? ''
			}
		})
	);

for (const { action, submit, when, person, lose, refusal } of [
	{
		action: 'Edit',
		submit: 'Save',
		when: 'that another person has now',
		person: own.personId,
		lose: giveAway,
		refusal: 'This booking is no longer available to you.'
	},
	{
		action: 'Decline',
		submit: 'Decline booking',
		when: 'after a withdrawn role',
		person: '4',
		lose: ({ makeMember }: Demo) => Effect.runPromise(makeMember('4')),
		refusal: 'You do not have the right to do this.'
	}
])
	test(`${action} on a booking ${when} keeps the input, and closing opens the list`, async ({
		page,
		start
	}) => {
		const demo = await start(some);
		await open(page, demo, { path: `/bookings/${own.id}`, person });
		await button(page, action).click();
		await write(reason(page), 'Pitch rehearsal');
		await lose(demo);
		await returnToTab(page);
		await expect(page.getByText('Booking not found')).toBeVisible();
		await expect(reason(page)).toHaveValue('Pitch rehearsal');
		await button(page, submit).click();
		await expect(page.getByRole('alert')).toContainText(refusal);
		await expect(reason(page)).toHaveValue('Pitch rehearsal');
		await page.getByRole('button', { name: 'Close' }).last().click();
		await button(page, 'Discard').click();
		await expect(page).toHaveURL(/\/bookings$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bookings');
		await expect(page.getByText('Booking not found')).toHaveCount(0);
	});

test('a form keeps the input when another person takes the booking as soon as it opened', async ({
	page,
	start
}) => {
	await stall(page, 200);
	const demo = await start(some);
	await open(page, demo, { path: `/bookings/${own.id}`, person: own.personId });
	await expect(button(page, 'Edit')).toBeVisible();
	await giveAway(demo);
	await button(page, 'Edit').click();
	await write(reason(page), 'Pitch rehearsal');
	await returnToTab(page);
	await expect(page.getByText('Booking not found')).toBeVisible();
	await expect(reason(page)).toHaveValue('Pitch rehearsal');
});

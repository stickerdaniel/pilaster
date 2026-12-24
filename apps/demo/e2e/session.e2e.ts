import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import type { Booking } from '../src/booking.ts';
import { open, set, test } from './demo.ts';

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
		await reason(page).fill('Pitch rehearsal');
		await reason(page).press('ArrowLeft');
		await Effect.runPromise(demo.endSessionsOf('4'));
		await page.evaluate(() => {
			for (const state of ['hidden', 'visible']) {
				Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
				document.dispatchEvent(new Event('visibilitychange'));
			}
		});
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

	await page.getByRole('link', { name: 'Sign out' }).click();
	const first = page.getByRole('alertdialog', { name: 'Sign in' });
	await expect(first).toBeVisible();
	await expect(codes).toHaveCount(0);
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
	await expect(codes).toHaveText(codesOf('9'));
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

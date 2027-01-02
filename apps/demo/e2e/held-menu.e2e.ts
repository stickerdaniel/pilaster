import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { atNow, block, CALENDAR, drawnWeek, hourOn } from './calendar.ts';
import { drawn, open, returnToTab, standsStill, test } from './demo.ts';

test.use({ timezoneId: 'Europe/Berlin', viewport: { width: 1000, height: 900 } });

type Booking = (typeof drawnWeek.bookings)[number];
const cutting = drawnWeek.bookings.find(
	({ reason, start }) => reason === 'Laser cutting' && start === hourOn(2, 18)
) as Booking;
const requested = {
	...drawnWeek,
	bookings: drawnWeek.bookings.map((booking): Booking =>
		booking === cutting ? { ...booking, status: 'requested' } : booking
	)
};

const items = (page: Page) => page.getByRole('menuitem');
const more = (page: Page) => page.getByRole('button', { name: 'More actions' });
const placesOf = (page: Page) =>
	items(page).evaluateAll((all) =>
		all.map((item) => [item.textContent, item.getBoundingClientRect().top])
	);

for (const { where, path, openMenu, aim, asks } of [
	{
		where: 'on the page of a booking',
		path: `/bookings/${cutting.id}`,
		openMenu: (page: Page) => more(page).click(),
		aim: 'Repeat',
		asks: /^Repeat /
	},
	{
		where: 'in the card of a booking',
		path: CALENDAR,
		openMenu: async (page: Page) => {
			await block(page, /^Laser cutting/).click();
			await more(page).click();
		},
		aim: 'Decline',
		asks: /^Decline /
	}
])
	test(`an open menu ${where} keeps its items when another person confirms it`, async ({
		page,
		start
	}) => {
		const demo = await start(requested);
		await atNow(page);
		await open(page, demo, { path });
		await openMenu(page);
		await expect(items(page).filter({ hasText: 'Remove' })).toBeVisible();
		await standsStill(page);
		const before = await placesOf(page);
		await Effect.runPromise(
			demo.client.ConfirmBooking({ bookingId: cutting.id, roomId: cutting.roomId })
		);
		await returnToTab(page);
		await expect(page.getByRole('button', { name: 'Confirm', includeHidden: true })).toHaveCount(0);
		await drawn(page);
		expect(await placesOf(page)).toEqual(before);
		await items(page).filter({ hasText: aim }).click();
		await expect(page.getByRole('dialog', { name: asks })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: asks })).toHaveCount(0);
		await openMenu(page);
		await expect(items(page).filter({ hasText: 'Resend code' })).toBeVisible();
	});

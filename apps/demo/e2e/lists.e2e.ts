import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { toInput } from '../src/bookings/format.ts';
import { firstFocus, manifest, open, set, test } from './demo.ts';

const HOUR = 3_600_000;
const { roomId, bookingIds } = manifest.R4;
const PAGE = `/rooms/${roomId}`;
const codes = (from: number, to: number) => bookingIds.slice(from, to).map((id) => `BK-${id}`);

const VIEWPORTS = [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const list = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const form = (page: Page) => page.locator('[role=dialog]:not([data-slot=toast])');
const codesIn = (page: Page) => list(page, 'Bookings').locator('tbody a');
const boxOf = (page: Page, selector: string) =>
	page.locator(selector).evaluate((node) => {
		const { x, y, right, bottom } = node.getBoundingClientRect();
		return { x, y, right, bottom };
	});

for (const viewport of VIEWPORTS) {
	test(`a folded list stays folded after a reload at ${viewport.width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		await open(page, full, { path: PAGE });
		await expect(codesIn(page)).toHaveText(codes(0, 5));
		const fold = list(page, 'Bookings').getByRole('button', { name: 'Bookings', exact: true });
		await fold.click();
		await expect(list(page, 'Bookings').locator('table')).toHaveCount(0);
		await page.reload();
		await expect(list(page, 'Repairs').locator('tbody a')).not.toHaveCount(0);
		await expect(fold).toHaveAttribute('aria-expanded', 'false');
		await expect(list(page, 'Bookings').locator('table')).toHaveCount(0);
		await fold.focus();
		await page.keyboard.press('Enter');
		await expect(codesIn(page)).toHaveText(codes(0, 5));
		await expect(fold).toBeFocused();
	});

	test(`a page of a list stands in the address, and Back shows the page before at ${viewport.width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		await open(page, full, { path: PAGE });
		await expect(codesIn(page)).toHaveText(codes(0, 5));
		const next = list(page, 'Bookings').getByRole('button', { name: 'Go to next page' });
		await next.scrollIntoViewIfNeeded();
		const place = () => next.evaluate((node) => node.getBoundingClientRect().y);
		const before = await place();
		await next.click();
		await expect(codesIn(page)).toHaveText(codes(5, 10));
		expect(await place()).toBe(before);
		await expect(next).toBeFocused();
		await expect(page).toHaveURL(/\?bookings\.page=2&/);
		await page.reload();
		await expect(codesIn(page)).toHaveText(codes(5, 10));
		await page.goBack();
		await expect(codesIn(page)).toHaveText(codes(0, 5));
		await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
	});

	test(`a booking made from a room leads back to it with the focus at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		const few = { ...set, bookings: set.bookings.slice(0, 8) };
		const own = few.bookings.find((booking) => booking.roomId === roomId);
		await page.setViewportSize(viewport);
		await open(page, await start(few), { path: PAGE });
		await expect(codesIn(page)).toHaveText([own?.code ?? '']);
		const create = list(page, 'Bookings').getByRole('button', { name: 'New booking' });
		await create.click();
		await firstFocus(page);
		await expect(page).toHaveURL(new RegExp(`/bookings/new\\?roomId=${roomId}$`));
		await page.keyboard.press('Escape');
		await expect(form(page)).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
		await expect(create).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(page.getByRole('combobox', { name: 'Room' })).toHaveText(manifest.R4.name);
		await page.getByRole('combobox', { name: 'Person' }).click();
		await page.getByRole('option', { name: set.persons[0]?.name ?? '' }).click();
		await expect(page.getByRole('option')).toHaveCount(0);
		await page.getByRole('combobox', { name: 'Team' }).click();
		await page.getByRole('option').first().click();
		const free = (own?.end ?? 0) + HOUR;
		await page.getByLabel('Start').fill(toInput(free));
		await form(page)
			.getByLabel('End')
			.fill(toInput(free + HOUR));
		await button(page, 'Create booking').click();
		await expect(form(page)).toHaveCount(0);
		await expect(codesIn(page)).toHaveText([own?.code ?? '', 'BK-9']);
		await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
		await expect(create).toBeFocused();
	});

	test(`nothing on the page moves when its lists load at ${viewport.width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		const reads = ['Page', 'Count', 'LastPage'];
		const { answer } = await open(page, full, {
			path: PAGE,
			held: ['Booking', 'Repair'].flatMap((name) => reads.map((read) => `${name}${read}`))
		});
		await expect(page.getByText('History')).toBeVisible();
		await expect(list(page, 'Bookings').locator('tbody tr[aria-hidden]')).toHaveCount(5);
		const places = () =>
			page
				.locator('h1, dl, aside, ol, section, section h2, thead th, [data-slot=table-container]')
				.evaluateAll((nodes) =>
					nodes.map((node) => {
						const { x, y, width, height } = node.getBoundingClientRect();
						return [node.tagName, x, y, width, height];
					})
				);
		const before = await places();
		expect(before.length).toBeGreaterThan(10);
		answer();
		await expect(codesIn(page)).toHaveText(codes(0, 5));
		await expect(list(page, 'Repairs').locator('tbody a')).not.toHaveCount(0);
		await expect(list(page, 'Repairs').locator('tbody tr[aria-hidden]')).toHaveCount(0);
		expect(await places()).toEqual(before);
	});

	test(`five rows fit into their list at ${viewport.width} px`, async ({ page, full }) => {
		await page.setViewportSize(viewport);
		await open(page, full, { path: PAGE });
		await expect(codesIn(page)).toHaveText(codes(0, 5));
		const box = list(page, 'Bookings').locator('[data-slot=table-container]');
		const hidden = await box.evaluate((node) => node.scrollHeight - node.clientHeight);
		expect(hidden).toBe(0);
	});
}

for (const { width, isBeside } of [
	{ width: 1440, isBeside: false },
	{ width: 1900, isBeside: true }
])
	test(`a list stands ${isBeside ? 'beside' : 'below'} the right column at ${width} px, where its columns ${isBeside ? 'fit' : 'need more room'}`, async ({
		page,
		start
	}) => {
		const demo = await start(set);
		for (const step of [1, 2, 3, 4]) {
			const longer = { capacity: 20 + step, rate: 20 + step, priceFactor: 2 + step };
			const later = { longestBooking: 600 + step, notice: 200 + step, pause: 60 + step };
			const last = { shortestBooking: 60 + step, confirmFrom: 20 + step };
			await Effect.runPromise(
				demo.client.ChangeRoom({ roomId, changes: { ...longer, ...later, ...last } })
			);
		}
		await page.setViewportSize({ width, height: 900 });
		await open(page, demo, { path: PAGE });
		await expect(codesIn(page)).toHaveText(codes(0, 5));
		const [fields, aside, bookings] = [
			await boxOf(page, 'div:has(> dl) >> nth=-1'),
			await boxOf(page, 'aside:has(ol)'),
			await boxOf(page, '[data-list=bookings]')
		];
		expect(aside.bottom).toBeGreaterThan(fields.bottom + 100);
		expect(bookings.y).toBeGreaterThan(isBeside ? fields.bottom : aside.bottom);
		expect(bookings.y < aside.bottom).toBe(isBeside);
		expect([bookings.x, bookings.right]).toEqual([fields.x, isBeside ? fields.right : aside.right]);
	});

import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import type { Booking } from '../src/booking.ts';
import { open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const nameOf = (id: string) => set.persons.find((person) => person.id === id)?.name ?? '';
const requested = few.bookings.find(({ status }) => status === 'requested') as Booking;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const status = (page: Page) => page.locator('[data-slot="badge"]').first();

for (const width of [1440, 390])
	test(`the keyboard alone creates, finds, changes and closes a room at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few));
		await expect(heading(page)).toHaveText('Bookings');
		const { keyboard } = page;
		const tabTo = async (control: Locator) => {
			for (let presses = 0; presses < 150; presses += 1) {
				if (await control.evaluate((node) => node === document.activeElement)) return;
				await keyboard.press(presses < 75 ? 'Tab' : 'Shift+Tab');
			}
			await expect(control).toBeFocused();
		};
		const press = async (control: Locator) => {
			await tabTo(control);
			await keyboard.press('Enter');
		};
		const type = async (label: string, text: string) => {
			await tabTo(page.getByLabel(label));
			await keyboard.type(text);
		};
		const surface = (name: string) => page.getByRole('dialog', { name, exact: true });

		if (width === 390) await press(button(page, 'Open sidebar'));
		await press(page.getByRole('link', { name: 'Rooms', exact: true }));
		await expect(heading(page)).toHaveText('Rooms');
		await expect(page).toHaveTitle('Rooms - Admin Panel');

		await press(button(page, 'New room'));
		await expect(surface('New room')).toBeInViewport({ ratio: 1 });
		await expect(page.getByLabel('Name')).toBeFocused();
		await keyboard.type('Attic');
		await type('Capacity', '12');
		await tabTo(page.getByRole('checkbox', { name: 'Intercom' }));
		await keyboard.press('Space');
		await type('Notes', 'Mind your head.');
		await press(button(page, 'Create room'));
		await expect(surface('New room')).toHaveCount(0);
		await expect(button(page, 'New room')).toBeFocused();

		await tabTo(page.getByRole('searchbox', { name: 'Search rooms' }));
		await keyboard.type('atti');
		await expect(page.locator('tbody tr')).toHaveCount(1);
		await press(page.getByRole('link', { name: 'Attic', exact: true }));
		await expect(heading(page)).toHaveText('Attic');
		await expect(page).toHaveTitle('Attic - Admin Panel');
		await expect(page.getByText('Mind your head.')).toBeVisible();

		const close = button(page, 'Close room');
		await press(close);
		await expect(close).toBeFocused();
		await expect(close).toHaveAccessibleDescription(/The intercom rings in this room\./);
		await expect(surface('Close Attic')).toHaveCount(0);

		if (width === 390) {
			await press(button(page, 'More actions'));
			await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeFocused();
			await keyboard.press('Enter');
		} else await press(button(page, 'Edit'));
		await expect(surface('Edit Attic')).toBeInViewport({ ratio: 1 });
		await tabTo(page.getByRole('checkbox', { name: 'Intercom' }));
		await keyboard.press('Space');
		await press(button(page, 'Save'));
		await expect(surface('Edit Attic')).toHaveCount(0);

		await press(close);
		await expect(surface('Close Attic')).toBeInViewport({ ratio: 1 });
		await press(surface('Close Attic').getByRole('button', { name: 'Close room', exact: true }));
		await expect(surface('Close Attic')).toHaveCount(0);
		await expect(status(page)).toHaveText('Closed');
		await expect(close).toHaveCount(0);
		await expect(heading(page)).toBeFocused();
	});

for (const [person, resource, width] of [
	['10', 'rooms', 1440],
	['10', 'rooms', 390],
	['1', 'rooms', 1440],
	['1', 'rooms', 390],
	['1', 'bookings', 1440]
] as const)
	test(`the buttons and rows of ${resource} stand where their placeholders stood for person ${person} at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const { answer } = await open(page, await start(set), {
			path: `/${resource}`,
			person,
			held: true
		});
		const places = () =>
			page.locator('main :is(a, button):not(tbody *), thead th, tbody tr').evaluateAll((parts) =>
				parts.map((part) => {
					const { x, y, width, height } = part.getBoundingClientRect();
					return [part.tagName, x, y, width, height];
				})
			);
		await expect(page.locator('tbody tr[aria-hidden]')).toHaveCount(25);
		const before = await places();
		answer();
		await expect(page.locator('tbody [data-row-link]')).toHaveCount(25);
		expect(await places()).toEqual(before);
		expect(before.find(([tag]) => tag === 'TR')?.[4]).toBe(49);
	});

for (const width of [1440, 390])
	test(`a page without actions stands where its placeholder stood at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const room = set.rooms.find(({ icom }) => !icom);
		const { answer } = await open(page, await start(set), {
			path: `/rooms/${room?.id}`,
			person: '10',
			held: true
		});
		const top = () =>
			page
				.locator('dl')
				.first()
				.evaluate((list) => list.getBoundingClientRect().top);
		const before = await top();
		answer();
		await expect(heading(page)).toHaveText(room?.name ?? '');
		expect(await top()).toBe(before);
	});

test('a long text in the history opens by keyboard on a phone', async ({ page, start }) => {
	const demo = await start(few);
	const [room] = set.rooms;
	const notes = `${'The heating is broken. '.repeat(20)}The end.`;
	await Effect.runPromise(
		demo.client.ChangeRoom({ roomId: room?.id ?? '', changes: { notes, capacity: 24 } })
	);
	await page.setViewportSize({ width: 390, height: 844 });
	await open(page, demo, { path: `/rooms/${room?.id}` });
	const entry = page.locator('ol li').filter({ hasText: 'Notes' });
	const height = () => entry.evaluate((node) => node.getBoundingClientRect().height);
	await expect(entry).toBeVisible();
	const short = await height();
	expect(short).toBeLessThan(180);
	const all = entry.getByRole('button', { name: 'Show all' });
	expect((await all.boundingBox())?.height).toBeGreaterThanOrEqual(32);
	await all.focus();
	await page.keyboard.press('Enter');
	await expect(entry).toContainText('The end.');
	const less = page.getByRole('button', { name: 'Show less' });
	await expect(less).toBeFocused();
	await page.keyboard.press('Enter');
	expect(await height()).toBe(short);
});

test('an open booking shows what another person does, without a move of this one', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: `/bookings/${requested.id}`, live: true });
	await expect(status(page)).toHaveText('Requested');
	await button(page, 'Edit').focus();
	const { id: bookingId, roomId } = requested;
	await Effect.runPromise(demo.client.ConfirmBooking({ bookingId, roomId }));
	await expect(status(page)).toHaveText('Confirmed');
	await expect(button(page, 'Edit')).toBeFocused();
	await Effect.runPromise(demo.client.RemoveBooking({ bookingId, roomId }));
	await expect(status(page)).toHaveText('Removed');
});

test('each step sends no more requests than the pages written by hand did', async ({
	page,
	start
}) => {
	const demo = await start(set);
	let sent: string[] = [];
	page.on('request', (request) => {
		const tag = /"tag":"([^"]+)"/.exec(request.postData() ?? '')?.[1];
		if (tag && !tag.endsWith('.watch')) sent.push(tag);
	});
	const row = (code: string) => page.getByRole('link', { name: code, exact: true }).waitFor();
	const toast = (text: string) => page.getByText(text).waitFor();
	const steps: ReadonlyArray<readonly [string, number, () => Promise<unknown>]> = [
		['open the list', 5, () => open(page, demo, { live: true }).then(() => row('BK-1'))],
		[
			'move one page',
			3,
			() =>
				button(page, 'Go to next page')
					.click()
					.then(() => row('BK-26'))
		],
		[
			'search',
			3,
			() =>
				page
					.getByRole('searchbox')
					.fill(nameOf(requested.personId))
					.then(() => row(requested.code))
		],
		[
			'run an action',
			6,
			async () => {
				await button(page, `Actions for ${requested.code}`).click();
				await page.getByRole('menuitem', { name: 'Confirm' }).click();
				await button(page, 'Confirm booking').click();
				await toast(`${requested.code} confirmed`);
			}
		],
		[
			'open a record',
			1,
			async () => {
				await page
					.getByRole('link', { name: requested.code, exact: true })
					.evaluate((link: HTMLElement) => link.click());
				await page.getByText('History').waitFor();
			}
		],
		[
			'open the form',
			1,
			async () => {
				await button(page, 'Edit').click();
				await page.getByText('No unsaved changes').waitFor();
			}
		],
		[
			'save',
			2,
			async () => {
				await page.getByLabel('Reason').fill('Quarterly review');
				await button(page, 'Save').click();
				await toast(`${requested.code} saved`);
			}
		]
	];
	const counted: Array<readonly [string, number]> = [];
	for (const [name, , step] of steps) {
		sent = [];
		await step();
		await page.waitForTimeout(500);
		counted.push([name, sent.length]);
	}
	for (const [index, [name, most]] of steps.entries())
		expect(counted[index]?.[1], `${name}: ${sent}`).toBeLessThanOrEqual(most);
	expect(counted[0]?.[1]).toBeGreaterThan(0);
});

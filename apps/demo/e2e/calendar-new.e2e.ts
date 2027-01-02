import { expect, type Locator, type Page } from '@playwright/test';
import { atNow, block, CALENDAR, drawnWeek, fromNow } from './calendar.ts';
import { dialogIn, holdBack, open, standsStill, tabTo, test, type Demo } from './demo.ts';

test.use({ timezoneId: 'Europe/Berlin', viewport: { width: 1440, height: 900 } });

const HOUR = 48;
const [PERSON, TEAM] = ['Brisa Ashdown', 'Team Lynx'];
const region = (page: Page) => page.getByRole('region', { name: /^Calendar, / });
const form = (page: Page) => page.getByRole('dialog', { name: 'New booking' });
const added = (page: Page) => page.locator('[data-slot=calendar-new-entry]');
const day = (page: Page, date: string) => page.locator(`[data-column][data-day="${date}"]`);
const room = (page: Page, name: string) => page.locator(`[data-column][data-name="${name}"]`);

const start = async (page: Page, demo: Demo, query = '', person?: string) => {
	await atNow(page);
	await open(page, demo, { path: `${CALENDAR}${query}`, ...(person !== undefined && { person }) });
	await expect(region(page)).toBeVisible();
	await expect(page.getByRole('button', { name: 'New booking' })).toBeVisible();
};

const pressAt = async (column: Locator, hour: number) => {
	const position = { x: 30, y: hour * HOUR };
	await column.hover({ position });
	await column.click({ position });
};

const roomNote = (page: Page) =>
	form(page)
		.getByRole('combobox', { name: 'Room' })
		.locator('> span')
		.first()
		.evaluate((label) => getComputedStyle(label, '::after').content);

const choose = async (page: Page, field: string, option: string) => {
	await form(page).getByRole('combobox', { name: field }).click();
	await page.getByRole('option', { name: option }).click();
	await expect(page.getByRole('listbox')).toHaveCount(0);
};

const fill = async (page: Page, reason = 'Pricing talk') => {
	await form(page).getByLabel('Reason').fill(reason);
	await choose(page, 'Person', PERSON);
	await choose(page, 'Team', TEAM);
};

test('the hours stay under the pointer as the bookings arrive', async ({ page, start: serve }) => {
	const bookings = await holdBack(page, 'BookingPage');
	await start(page, await serve(drawnWeek));
	await day(page, '2026-12-30').hover({ position: { x: 30, y: 14.2 * HOUR } });
	bookings.release();
	await expect(region(page).getByText('All day', { exact: true })).toBeVisible();
	await page.mouse.down();
	await page.mouse.up();
	await expect(added(page)).toHaveText('New booking2 – 3pm');
});

test('a click on free time books it, and the booking stands where it was drawn', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	await pressAt(day(page, '2026-12-30'), 14.2);
	await expect(added(page)).toHaveText('New booking2 – 3pm');
	await expect(form(page).getByLabel('Reason')).toBeFocused();
	await expect(form(page).getByLabel('Start')).toHaveAccessibleDescription('Berlin time');
	await fill(page);
	await choose(page, 'Room', 'Harbor Room');
	await expect(added(page)).toHaveText('Pricing talk2 – 3pm');
	await expect(form(page).getByRole('combobox', { name: 'Room' })).toHaveText('Harbor Room');
	await expect.poll(() => roomNote(page)).toBe('"12 seats"');
	await form(page).getByRole('button', { name: 'Create booking' }).click();
	const made = block(
		page,
		/^Pricing talk, .+, Harbor Room, Wednesday, December 30, 2 – 3pm, Requested$/
	);
	await expect(made).toBeFocused();
	await expect(added(page)).toHaveCount(0);
	await expect(form(page)).toHaveCount(0);
	await page.reload();
	await expect(made).toBeVisible();
});

test('the focus reaches the new booking when the week comes late', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	await pressAt(day(page, '2026-12-30'), 14.2);
	await fill(page);
	await choose(page, 'Room', 'Harbor Room');
	const reads: Array<() => void> = [];
	let isHeld = true;
	await page.route('**/api/', async (route) => {
		if (isHeld && route.request().postData()?.includes('"tag":"BookingPage"'))
			await new Promise<void>((go) => reads.push(go));
		await route.continue();
	});
	await form(page).getByRole('button', { name: 'Create booking' }).click();
	await expect(form(page)).toHaveCount(0);
	await expect(region(page)).toBeFocused();
	await expect(added(page)).toHaveText('Pricing talk2 – 3pm');
	isHeld = false;
	for (const go of reads) go();
	await expect(block(page, /^Pricing talk, .+, Harbor Room/)).toBeFocused();
	await expect(added(page)).toHaveCount(0);
});

test('a drag over free time names the room, and a changed start keeps the length', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek), '?view=day&day=2026-12-29');
	const studio = room(page, 'Studio');
	await studio.scrollIntoViewIfNeeded();
	const box = await studio.boundingBox();
	if (!box) throw new Error('no column');
	await page.mouse.move(box.x + 40, box.y + 10 * HOUR + 2);
	await page.mouse.down();
	await page.mouse.move(box.x + 44, box.y + 11.5 * HOUR - 2, { steps: 5 });
	await page.mouse.up();
	await expect(added(page)).toHaveText('New booking10 – 11:30am');
	await expect(form(page).getByRole('combobox', { name: 'Room' })).toHaveText('Studio');
	await expect.poll(() => roomNote(page)).toBe('"6 seats"');
	await form(page).getByLabel('Start').fill('16:15');
	await expect(form(page).getByLabel('End')).toHaveValue('17:45');
	await form(page).getByLabel('End').fill('00:30');
	await expect(added(page).first()).toHaveText('New booking4:15pm – 12:30am');
	await form(page).getByLabel('Day').fill('2027-01-06');
	await expect(page).toHaveURL(/day=2027-01-06/);
	await expect(added(page).first()).toBeVisible();
	await expect(form(page).getByLabel('End')).toHaveValue('00:30');
});

test('a click beside the form closes it, and asks first once something is typed', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek));
	await pressAt(day(page, '2026-12-30'), 14.2);
	await expect(form(page)).toBeVisible();
	await pressAt(day(page, '2026-12-29'), 12.5);
	await expect(form(page)).toHaveCount(0);
	await expect(added(page)).toHaveCount(0);
	await pressAt(day(page, '2026-12-30'), 14.2);
	await form(page).getByLabel('Reason').fill('Pricing talk');
	await pressAt(day(page, '2026-12-29'), 12.5);
	const question = page.getByRole('alertdialog', { name: 'Discard what you typed?' });
	await question.getByRole('button', { name: 'Keep editing' }).click();
	await expect(question).toHaveCount(0);
	await expect(form(page).getByLabel('Reason')).toHaveValue('Pricing talk');
	await page.keyboard.press('Escape');
	await question.getByRole('button', { name: 'Discard' }).click();
	await expect(form(page)).toHaveCount(0);
	await expect(added(page)).toHaveCount(0);
});

test('"More options" takes along what is typed, and Cancel leads back to the week', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek), '?view=week&day=2027-01-06');
	await pressAt(day(page, '2027-01-07'), 14.2);
	await fill(page);
	await choose(page, 'Room', 'Loft');
	await form(page).getByRole('button', { name: 'More options' }).click();
	const whole = page.getByRole('dialog', { name: 'New booking' });
	await expect(page).toHaveURL(/\/bookings\/new$/);
	await expect(whole).toHaveCount(1);
	await expect(whole.getByRole('combobox', { name: 'Room' })).toHaveText('Loft');
	await expect(whole.getByRole('combobox', { name: 'Person' })).toContainText(PERSON);
	await expect(whole.getByRole('combobox', { name: 'Team' })).toHaveText(TEAM);
	await expect(whole.getByLabel('Start')).toHaveValue('2027-01-07T14:00');
	await expect(whole.getByLabel('End')).toHaveValue('2027-01-07T15:00');
	await expect(whole.getByLabel('End')).toHaveAccessibleDescription('Berlin time');
	await expect(whole.getByLabel('Reason')).toHaveValue('Pricing talk');
	await whole.getByRole('button', { name: 'Cancel' }).click();
	await page
		.getByRole('alertdialog', { name: 'Discard what you typed?' })
		.getByRole('button', { name: 'Discard' })
		.click();
	await expect(region(page)).toHaveAccessibleName('Calendar, Week of Monday, January 4');
	await expect(page).toHaveURL(/calendar\?.*day=2027-01-0/);
	await page.goForward();
	await expect(whole.getByLabel('Start')).toHaveValue('');
	await expect(whole.getByLabel('Reason')).toHaveValue('');
});

test('"Create another" after "More options" starts with an empty form', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek), '?view=day&day=2026-12-30');
	await pressAt(room(page, 'Loft'), 14.2);
	await fill(page);
	await form(page).getByRole('button', { name: 'More options' }).click();
	await expect(page).toHaveURL(/\/bookings\/new$/);
	await form(page).getByText('Create another').click();
	await form(page).getByRole('button', { name: 'Create booking' }).click();
	await expect(form(page).getByLabel('Reason')).toHaveValue('');
	await expect(form(page).getByLabel('Start')).toHaveValue('');
	await expect(form(page).getByRole('combobox', { name: 'Room' })).toHaveText('Choose a room');
});

test('a new booking that somebody removes at once is gone before the week is read', async ({
	page,
	start: serve
}) => {
	await fromNow(page);
	await open(page, await serve(drawnWeek), { path: `${CALENDAR}?view=day&day=2026-12-30` });
	await pressAt(room(page, 'Loft'), 14.2);
	await fill(page);
	await form(page).getByRole('button', { name: 'Create booking' }).click();
	const made = block(page, /^Pricing talk, .+, Loft/);
	await expect(made).toBeFocused();
	await expect(added(page)).toHaveCount(0);
	const weeks = await holdBack(page, 'BookingPage');
	await page.keyboard.press('Delete');
	const question = page.getByRole('dialog', { name: /^Remove/ });
	await question.getByRole('button', { name: 'Remove booking' }).click();
	await expect(made).toHaveCount(0);
	await expect.poll(() => weeks.held.length).toBeGreaterThan(0);
	await expect(question).toHaveCount(0);
	await expect(added(page)).toHaveCount(0);
	weeks.release();
});

test('an occupied time stands at the times, and the form keeps what is typed', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek), '?view=day&day=2026-12-29');
	await pressAt(room(page, 'Kiln Hall'), 14.2);
	await fill(page);
	await form(page).getByLabel('End').fill('15:30');
	await form(page).getByRole('button', { name: 'Create booking' }).click();
	await expect(form(page).getByRole('alert')).toHaveText(/^The room is occupied on /);
	await expect(form(page).getByLabel('Start')).toBeFocused();
	await expect(added(page)).toHaveText('Pricing talk2 – 3:30pm');
	await form(page).getByLabel('End').fill('15:00');
	await expect(form(page).getByRole('alert')).toHaveCount(0);
	await form(page).getByRole('button', { name: 'Create booking' }).click();
	await expect(block(page, /^Pricing talk, .+, Kiln Hall, .* 2 – 3pm/)).toBeVisible();
});

test('an answer that never comes keeps the form, and sending again books once', async ({
	page,
	start: serve
}) => {
	await start(page, await serve(drawnWeek), '?view=day&day=2026-12-30');
	await pressAt(room(page, 'Loft'), 14.2);
	await fill(page);
	await page.route('**/api/', async (route) => {
		if (!route.request().postData()?.includes('"tag":"SubmitBooking"')) return route.continue();
		await route.fetch();
		return route.abort();
	});
	await form(page).getByRole('button', { name: 'Create booking' }).click();
	const again = form(page).getByRole('button', { name: 'Send again' });
	await expect(again).toBeVisible({ timeout: 20_000 });
	await expect(form(page).getByText('No answer from the server')).toBeVisible();
	await expect(form(page).getByRole('button', { name: 'More options' })).toHaveCount(0);
	await page.unroute('**/api/');
	await again.click();
	await expect(form(page)).toHaveCount(0);
	await expect(block(page, /^Pricing talk, .+, Loft/)).toHaveCount(1);
});

test('the keyboard alone books, edits and removes', async ({ page, start: serve }) => {
	await start(page, await serve(drawnWeek));
	await region(page).focus();
	await page.keyboard.press('c');
	await expect(form(page).getByLabel('Reason')).toBeFocused();
	await expect(added(page)).toHaveText('New booking2 – 3pm');
	await page.keyboard.type('Pricing talk');
	await expect(form(page).getByLabel('Reason')).toHaveValue('Pricing talk');
	for (const [field, option] of [
		['Room', 'Kiln Hall'],
		['Person', PERSON],
		['Team', TEAM]
	] as const) {
		await tabTo(form(page).getByRole('combobox', { name: field }));
		await page.keyboard.press('Enter');
		await page.keyboard.type(option);
		await expect(page.getByRole('option', { name: option, exact: true })).toBeVisible();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('listbox')).toHaveCount(0);
	}
	await tabTo(form(page).getByRole('button', { name: 'Create booking' }));
	await page.keyboard.press('Enter');
	const made = block(page, /^Pricing talk, .+, Kiln Hall/);
	await expect(made).toBeFocused();
	await page.keyboard.press('Delete');
	const question = page.getByRole('dialog', { name: /^Remove/ });
	await question.getByRole('button', { name: 'Keep booking' }).press('Enter');
	await expect(question).toHaveCount(0);
	await expect(made).toBeFocused();
	await page.keyboard.press('e');
	await expect(page.getByRole('dialog', { name: /^Edit/ })).toBeVisible();
	await expect(page).toHaveURL(/\/edit$/);
	await page.keyboard.press('Escape');
	await expect(made).toBeFocused();
	await page.keyboard.press('Backspace');
	await question.getByRole('button', { name: 'Remove booking' }).press('Enter');
	await expect(made).toHaveCount(0);
});

test('the keys edit and remove the booking whose card is open', async ({ page, start: serve }) => {
	await start(page, await serve(drawnWeek));
	const visit = block(page, /^Client visit, .+, Loft, Monday/);
	await visit.click();
	await expect(page.getByRole('dialog', { name: 'Client visit' })).toBeVisible();
	await page.keyboard.press('Delete');
	const question = page.getByRole('dialog', { name: /^Remove/ });
	await question.getByRole('button', { name: 'Keep booking' }).click();
	await expect(question).toHaveCount(0);
	await page.keyboard.press('e');
	await expect(page).toHaveURL(/\/edit$/);
	await expect(page.getByRole('dialog', { name: /^Edit/ })).toBeVisible();
});

test('a member finds no way to book, and the reception books but edits nothing', async ({
	page,
	start: serve
}) => {
	const demo = await serve(drawnWeek);
	const [member, reception] = ['member', 'reception'].map(
		(role) => drawnWeek.persons.find((person) => person.role === role)?.id
	);
	await start(page, demo, '', reception);
	const visited: string[] = [];
	page.on('framenavigated', (frame) => visited.push(frame.url()));
	await block(page, /^Client visit, .+, Loft, Monday/).focus();
	await page.keyboard.press('e');
	await page.keyboard.press('Delete');
	await expect(dialogIn(page)).toHaveCount(0);
	await pressAt(day(page, '2026-12-30'), 14.2);
	await expect(form(page)).toBeVisible();
	expect(visited.filter((url) => url.includes('/edit'))).toEqual([]);
	await atNow(page);
	await open(page, demo, { path: CALENDAR, person: member });
	await expect(region(page)).toBeVisible();
	await expect(page.getByText(/^Week of .* bookings?$/)).toBeAttached();
	await expect(page.getByRole('button', { name: 'New booking' })).toHaveCount(0);
	await pressAt(day(page, '2026-12-30'), 14.2);
	await page.keyboard.press('c');
	await expect(form(page)).toHaveCount(0);
});

for (const height of [844, 664])
	test.describe(`on a phone ${height} px high`, () => {
		test.use({ viewport: { width: 390, height }, hasTouch: true });

		test('a tap on free time opens the form as a sheet, and it books', async ({
			page,
			start: serve
		}) => {
			await start(page, await serve(drawnWeek), '?view=day&day=2026-12-30');
			await room(page, 'Harbor Room').tap({ position: { x: 30, y: 14.2 * HOUR } });
			await expect(form(page).getByRole('combobox', { name: 'Room' })).toHaveText('Harbor Room');
			await expect.poll(() => roomNote(page)).toBe('"12 seats"');
			await standsStill(page);
			const topOf = async (part: Locator) => (await part.boundingBox())?.y ?? 0;
			expect((await topOf(form(page))) - (await topOf(added(page)))).toBeGreaterThan(20);
			await fill(page);
			await form(page).getByRole('button', { name: 'Create booking' }).tap();
			await expect(block(page, /^Pricing talk, .+, Harbor Room, .* 2 – 3pm/)).toBeVisible();
		});
	});

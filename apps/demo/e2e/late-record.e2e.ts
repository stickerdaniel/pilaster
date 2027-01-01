import { expect, type Page } from '@playwright/test';
import { firstFocus, open, set, tabTo, test, three } from './demo.ts';

const [booking] = three.bookings as [(typeof three.bookings)[number]];
const [room] = set.rooms as [(typeof set.rooms)[number]];
const [repair] = set.repairs as [(typeof set.repairs)[number]];
const part = set.parts.find(
	({ internal, price, archived }) => internal && price !== null && !archived
) as (typeof set.parts)[number];
const CODE = '**/assets/record-*.js';
const READER = '**/assets/reader-*.js';
const LINES = '**/assets/part-lines-*.js';
const HISTORY = '**/assets/linked-history-*.js';

const hold = async (page: Page) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	await page.route(CODE, async (route) => {
		await promise;
		await route.continue();
	});
	return resolve;
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('a skeleton stands in the place of a record until its code has arrived', async ({
	page,
	few
}) => {
	const release = await hold(page);
	await open(page, few);
	await page.getByRole('link', { name: booking.code }).click();
	await expect(page.getByText('Loading booking...')).toBeAttached();
	release();
	await expect(page.getByRole('heading', { level: 1, name: booking.code })).toBeVisible();
	await expect(page.getByText('Loading booking...')).toHaveCount(0);
});

test('a form that a person asks for early opens with its code, and closes to its button', async ({
	page,
	few
}) => {
	const release = await hold(page);
	await open(page, few);
	await button(page, 'New booking').click();
	await expect(page).toHaveURL(/\/bookings\/new$/);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	release();
	await firstFocus(page);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(button(page, 'New booking')).toBeFocused();
});

test('a page stays in sight until the form that covers it has its code, and gets the focus back', async ({
	page,
	few
}) => {
	const release = await hold(page);
	await open(page, few, { path: '/rooms' });
	await button(page, 'New room').click();
	await expect(page).toHaveURL(/\/rooms\/new$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
	await expect(button(page, 'New room')).toBeFocused();
	release();
	await firstFocus(page);
	await expect(button(page, 'New room')).toHaveCount(0);
	await button(page, 'Cancel').click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(button(page, 'New room')).toBeFocused();
});

const path = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' });

for (const width of [1440, 1024, 390])
	test(`a form whose code comes after its record opens with the focus in it at ${width} px`, async ({
		page,
		few
	}) => {
		await page.setViewportSize({ width, height: 844 });
		const release = await hold(page);
		await open(page, few, { path: `/bookings/${booking.id}/edit` });
		await expect(path(page)).toContainText(booking.code);
		release();
		await firstFocus(page);
	});

test('a form whose code comes after its record tells its help before its choices', async ({
	page,
	few
}) => {
	const release = await hold(page);
	const { answer } = await open(page, few, {
		path: `/rooms/${room.id}/edit`,
		held: ['RoomChoices']
	});
	await expect(path(page)).toContainText(room.name);
	release();
	await firstFocus(page);
	await expect(page.getByLabel('Bookable by members')).toHaveAccessibleDescription(
		'The office can book every open room.'
	);
	answer();
});

test('an action without a question runs once its code has arrived', async ({ page, few }) => {
	const release = await hold(page);
	await open(page, few, { path: '/parts' });
	await button(page, `Actions for ${part.name}`).click();
	await page.getByRole('menuitem', { name: 'Show to everybody', exact: true }).click();
	release();
	await expect(page.getByText(`${part.name} is shown to everybody`)).toBeVisible();
});

test('an action without parts runs, and a form with parts says it, when the code of the lines is lost', async ({
	page,
	few
}) => {
	await page.route(LINES, (route) => route.abort());
	await open(page, few, { path: `/parts/${part.id}` });
	await button(page, 'Show to everybody').click();
	await expect(page.getByText(`${part.name} is shown to everybody`)).toBeVisible();
	await expect(button(page, 'Show to everybody')).toHaveCount(0);
	await button(page, 'Edit').click();
	await expect(page.getByRole('alert')).toHaveText('The form did not arrive. Load it again');
	await expect(button(page, 'Edit')).toBeEnabled();
	await expect(button(page, 'Edit')).not.toHaveAttribute('aria-busy');
	await page.unroute(LINES);
	await tabTo(page.getByRole('link', { name: 'Load it again' }));
	await page.keyboard.press('Enter');
	await firstFocus(page);
	await expect(button(page, 'Add size')).toBeVisible();
});

test('a person reads that a form or a record did not arrive', async ({ page, few }) => {
	await page.route(CODE, (route) => route.abort());
	await open(page, few);
	await button(page, 'New booking').click();
	await expect(page.getByRole('alert')).toHaveText('The form did not arrive. Load it again');
	await page.goBack();
	await expect(page.getByRole('alert')).toHaveCount(0);
	await page.getByRole('link', { name: booking.code }).click();
	await expect(page.getByRole('alert')).toHaveText('This page did not arrive. Load it again');
	await page.unroute(CODE);
	await tabTo(page.getByRole('link', { name: 'Load it again' }));
	await page.keyboard.press('Enter');
	await expect(page.getByRole('heading', { level: 1, name: booking.code })).toBeVisible();
});

const lose = async (page: Page) => {
	await page.route(CODE, (route) => route.abort());
	return () => page.unroute(CODE);
};
const loadAgain = async (page: Page) => {
	await tabTo(page.getByRole('link', { name: 'Load it again' }));
	await page.keyboard.press('Enter');
};
const ANY_CODE = /\/assets\/index-[^/]+\.js$/;

test('the message of a lost record stays when the answer comes later', async ({ page, few }) => {
	const find = await lose(page);
	const { answer, settled } = await open(page, few, {
		path: `/bookings/${booking.id}`,
		held: true
	});
	const message = page.getByRole('alert');
	await expect(message).toHaveText('This page did not arrive. Load it again');
	await find();
	answer();
	await settled(ANY_CODE);
	await expect(message).toHaveText('This page did not arrive. Load it again');
	await loadAgain(page);
	await expect(page.getByRole('heading', { level: 1, name: booking.code })).toBeVisible();
});

const askForLink = async (page: Page) => {
	await button(page, `Actions for ${room.name}`).click();
	await page.getByRole('menuitem', { name: 'Calendar link', exact: true }).click();
};

for (const { what, path, ask, askAgain } of [
	{ what: 'at its own address', path: '/repairs/new' },
	{
		what: 'over a list',
		path: '/repairs',
		ask: (page: Page) => button(page, 'New repair').click()
	},
	{ what: 'of an action in a row', path: '/rooms', ask: askForLink, askAgain: askForLink }
])
	test(`the message of a lost form ${what} stays while other code arrives`, async ({
		page,
		few
	}) => {
		const find = await lose(page);
		const { promise, resolve } = Promise.withResolvers<void>();
		await page.route(READER, async (route) => {
			await promise;
			await route.fallback();
		});
		const { settled } = await open(page, few, { path });
		await ask?.(page);
		const message = page.getByRole('alert');
		await expect(message).toHaveText('The form did not arrive. Load it again');
		await find();
		resolve();
		await settled(ANY_CODE);
		await expect(message).toHaveText('The form did not arrive. Load it again');
		await page.getByRole('link', { name: 'Load it again' }).click();
		await expect(message).toHaveCount(0);
		await askAgain?.(page);
		await firstFocus(page);
	});

for (const { what, path, name } of [
	{ what: 'beside its record', path: `/bookings/${booking.id}/edit`, name: booking.code },
	{ what: 'in place of its record', path: `/rooms/${room.id}/edit`, name: room.name }
])
	for (const width of [1440, 390])
		test(`a form ${what} leaves the message of a lost record in sight at ${width} px`, async ({
			page,
			few
		}) => {
			await page.setViewportSize({ width, height: 844 });
			const find = await lose(page);
			const { answer, settled } = await open(page, few, { path, held: true });
			const message = page.getByRole('alert');
			await expect(message).toHaveText('This page did not arrive. Load it again');
			await find();
			answer();
			await settled(ANY_CODE);
			await expect(button(page, 'Cancel')).toHaveCount(0);
			await expect(message).toHaveText('This page did not arrive. Load it again');
			await message.getByRole('link').click();
			await firstFocus(page);
			await button(page, 'Cancel').click();
			await expect(button(page, 'Cancel')).toHaveCount(0);
			await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
			await expect(message).toHaveCount(0);
		});

test('a form opens over a list after a person went back from a lost record', async ({
	page,
	few
}) => {
	await page.route(HISTORY, (route) => route.abort());
	await open(page, few, { path: '/repairs' });
	const row = page.getByRole('row').nth(1);
	await row.getByRole('link').first().click();
	await expect(page.getByRole('alert')).toHaveText('This page did not arrive. Load it again');
	await page.goBack();
	await row.getByRole('button', { name: /^Actions for/ }).click();
	await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
	await firstFocus(page);
});

test('a form keeps its text when its record is lost later, and closes to the record', async ({
	page,
	few
}) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	await page.route(HISTORY, async (route) => {
		await promise;
		await route.abort();
	});
	const { settled } = await open(page, few, { path: `/repairs/${repair.id}/edit` });
	await firstFocus(page);
	const title = page.getByLabel('Title', { exact: true });
	await title.fill('Choir');
	const lost = page.waitForEvent('requestfailed', (request) =>
		request.url().includes('linked-history')
	);
	resolve();
	await lost;
	await settled();
	await expect(title).toHaveValue('Choir');
	await title.fill(repair.title);
	await page.unroute(HISTORY);
	await button(page, 'Cancel').click();
	await expect(button(page, 'Cancel')).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 1, name: repair.title })).toBeVisible();
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('formatted text waits for its reader, and a person never sees its marks', async ({
	page,
	full
}) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	let held = 0;
	await page.route('**/assets/*.js', async (route) => {
		const response = await route.fetch();
		if ((await response.text()).includes('CounterClockwiseContourIntegral')) {
			held += 1;
			await promise;
		}
		await route.fulfill({ response });
	});
	const { settled } = await open(page, full, { path: `/repairs/${repair.id}` });
	await expect.poll(() => held).toBe(1);
	await expect(page.getByText('Loading repair...')).toBeAttached();
	await expect(page.getByText('## Before')).toHaveCount(0);
	resolve();
	await settled();
	await expect(page.getByRole('heading', { name: 'Before the technician comes' })).toBeVisible();
	await expect(page.getByText('## Before')).toHaveCount(0);
});

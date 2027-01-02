import { expect, type Locator, type Page } from '@playwright/test';
import { drawn, openBoard, tabTo, test } from './demo.ts';

const PHONE = { width: 390, height: 844 };

const form = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const room = (page: Page) => form(page, 'New room');
const location = (page: Page) => form(page, 'New location');
const field = (within: Locator, name = 'Location') =>
	within.getByRole('combobox', { name: new RegExp(`^${name}( \\(optional\\))?$`) });
const discard = (page: Page) => page.getByRole('alertdialog', { name: 'Discard what you typed?' });
const row = (page: Page, name: string) => page.getByRole('option', { name, exact: true });
const note = (page: Page, one: string) =>
	page.getByText(`Created. It stays, even if you cancel this ${one}.`);

const openAt = (page: Page, path: string, person?: string) =>
	openBoard(page, path, 'e2e/venue.html', person);

const ask = async (page: Page, picker: Locator, text: string) => {
	await picker.focus();
	await page.keyboard.press('Enter');
	await expect(
		page
			.getByRole('textbox', { name: 'Search location' })
			.or(page.getByRole('combobox', { name: 'Search location' }))
			.filter({ visible: true })
	).toBeFocused();
	await page.keyboard.type(text);
	const added = row(page, `New location “${text}”`);
	await expect(added).toHaveAttribute('data-highlighted', '');
	await page.keyboard.press('Enter');
	await expect(location(page).getByLabel('Name')).toBeFocused();
};

const boxOf = async (locator: Locator) => {
	await expect(locator.page().locator('[role=dialog][data-starting-style]')).toHaveCount(0);
	await locator.evaluate((node) =>
		Promise.all(
			node.ownerDocument
				.getAnimations()
				.filter(({ playState }) => playState === 'running')
				.map(({ finished }) => finished.catch(() => undefined))
		)
	);
	const box = await locator.boundingBox();
	if (!box) throw new Error('The element has no box');
	return box;
};

for (const [name, size] of [
	['on a wide screen', { width: 1440, height: 900 }],
	['on a phone', PHONE]
] as const)
	test.describe(name, () => {
		test.use({ viewport: size });

		test('the keyboard alone creates a location and goes on in the room', async ({ page }) => {
			await openAt(page, '/rooms/new');
			await room(page).getByLabel('Name').fill('Studio');
			const picker = field(room(page));
			const before = await boxOf(picker);
			await ask(page, picker, 'Harbour');
			await page.keyboard.type(' View');
			await expect(location(page).getByLabel('Name')).toHaveValue('Harbour View');
			await page.keyboard.press('Enter');
			await expect(location(page)).toHaveCount(0);
			await expect(picker).toBeFocused();
			await expect(picker).toHaveText('Harbour View');
			await expect(note(page, 'room')).toBeVisible();
			await expect(room(page).getByLabel('Name')).toHaveValue('Studio');
			const after = await boxOf(picker);
			expect([after.x, after.y]).toEqual([before.x, before.y]);
			await page.keyboard.press('Tab');
			await expect(room(page).getByLabel('Seats')).toBeFocused();
			expect(await page.evaluate(() => window.venue.sent())).toBe(1);
		});

		test('Escape closes one form at a time, and asks where something was typed', async ({
			page
		}) => {
			await openAt(page, '/rooms/new');
			await ask(page, field(room(page)), 'Harbour');
			await page.keyboard.press('Escape');
			await expect(discard(page)).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(discard(page)).toHaveCount(0);
			await expect(location(page)).toBeVisible();
			await page.keyboard.press('Escape');
			await discard(page).getByRole('button', { name: 'Discard' }).click();
			await expect(location(page)).toHaveCount(0);
			await expect(room(page)).toBeVisible();
			await expect(field(room(page))).toBeFocused();

			await field(room(page)).click();
			await row(page, 'New location').click();
			await expect(location(page).getByLabel('Name')).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(location(page)).toHaveCount(0);
			await expect(room(page)).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(room(page)).toHaveCount(0);
		});

		test('the calendar keeps its small form behind the new location', async ({ page }) => {
			await openAt(page, '/events/calendar');
			await page.getByRole('button', { name: 'New event' }).click();
			const event = form(page, 'New event');
			await event.getByLabel('Title').fill('Fair');
			await ask(page, field(event), 'Harbour');
			await page.keyboard.press('Enter');
			await expect(location(page)).toHaveCount(0);
			await expect(field(event)).toHaveText('Harbour');
			await expect(event.getByLabel('Title')).toHaveValue('Fair');
		});
	});

test('the first form stands still and in sight behind a dialog, and a room comes as a panel', async ({
	page
}) => {
	await openAt(page, '/rooms/new');
	await ask(page, field(room(page)), 'Harbour');
	await expect(location(page)).toHaveAttribute('data-shape', 'dialog');
	await openAt(page, '/events/new');
	await field(form(page, 'New event'), 'Room').click();
	await row(page, 'New room').click();
	await expect(room(page)).toHaveAttribute('data-shape', 'panel');
});

test('on a phone both forms are sheets', async ({ page }) => {
	await page.setViewportSize(PHONE);
	await openAt(page, '/events/new');
	await field(form(page, 'New event'), 'Room').click();
	await row(page, 'New room').click();
	await ask(page, field(room(page)), 'Harbour');
	for (const sheet of [room(page), location(page)])
		await expect(sheet).toHaveAttribute('data-slot', 'drawer-content');
});

test('a mouse that rests on the list leaves the highlighted row to the keyboard', async ({
	page
}) => {
	await openAt(page, '/rooms/new');
	const picker = field(room(page));
	await picker.click();
	const { x, y } = await boxOf(row(page, 'Annex'));
	await page.mouse.move(x + 40, y + 10);
	await page.keyboard.type('Harbour');
	await expect(row(page, 'New location “Harbour”')).toHaveAttribute('data-highlighted', '');
	await page.keyboard.press('Enter');
	await expect(location(page).getByLabel('Name')).toHaveValue('Harbour');
});

test('the last row stays in sight while the list scrolls', async ({ page }) => {
	await openAt(page, '/rooms');
	const opens = page.getByRole('button', { name: 'New room' });
	await expect(opens).toBeVisible();
	await page.evaluate(async () => {
		for (let nth = 0; nth < 30; nth += 1) await window.venue.add(`more-${nth}`, `Place ${nth}`);
	});
	await opens.click();
	await field(room(page)).click();
	const last = row(page, 'New location');
	await expect(last).toBeInViewport({ ratio: 1 });
	for (let presses = 0; presses < 9; presses += 1) await page.keyboard.press('ArrowDown');
	const highlighted = page.locator('[role=option][data-highlighted]').filter({ visible: true });
	await expect(highlighted).toHaveText('Place 11');
	const roomAboveLast = async () => {
		const [item, foot] = [await boxOf(highlighted), await boxOf(last)];
		return foot.y - item.y - item.height;
	};
	await expect.poll(roomAboveLast).toBeGreaterThanOrEqual(0);
	await expect(last).toBeInViewport({ ratio: 1 });
	const lowest = await page
		.getByRole('listbox')
		.filter({ visible: true })
		.evaluate((list) => {
			const { left, width, bottom } = list.getBoundingClientRect();
			return document.elementFromPoint(left + width / 2, bottom - 1)?.textContent;
		});
	expect(lowest).toBe('New location');
});

test('a cell and a filter offer the locations that exist, and no new one', async ({ page }) => {
	await openAt(page, '/events');
	await page.locator('[data-cell="locationId"]').focus();
	await page.keyboard.press('Enter');
	const cell = page.getByRole('group', { name: 'Location of Fair' }).getByLabel('Search location');
	await expect(cell).toBeFocused();
	await expect(row(page, 'Annex')).toBeVisible();
	await page.keyboard.type('Harbour');
	await expect(page.getByText('No matches.')).toBeVisible();
	await expect(page.getByRole('option', { name: /^New / })).toHaveCount(0);
	await openAt(page, '/events');
	await page.getByRole('button', { name: 'All locations' }).click();
	await expect(row(page, 'Annex')).toBeVisible();
	await expect(page.getByRole('option', { name: /^New / })).toHaveCount(0);
});

test('Back asks in the upper form first, and then in the lower one', async ({ page }) => {
	await openAt(page, '/rooms');
	await page.getByRole('button', { name: 'New room' }).click();
	await room(page).getByLabel('Name').fill('Studio');
	await ask(page, field(room(page)), 'Harbour');
	await page.goBack();
	await expect(discard(page)).toHaveCount(1);
	await discard(page).getByRole('button', { name: 'Discard' }).click();
	await expect(location(page)).toHaveCount(0);
	await expect(room(page).getByLabel('Name')).toHaveValue('Studio');
	await expect(discard(page)).toHaveCount(1);
	await discard(page).getByRole('button', { name: 'Keep editing' }).click();
	await expect(room(page)).toBeVisible();
});

const closing = (within: Locator) => within.and(within.page().locator('[data-ending-style]'));

const closeSlowly = async (page: Page) => {
	await expect(location(page)).toHaveCSS('opacity', '1');
	await page.addStyleTag({
		content: '[data-ending-style] { transition-duration: 4s !important; }'
	});
};

test('the first form opens again while both forms close, and starts empty', async ({ page }) => {
	await openAt(page, '/rooms');
	await page.getByRole('button', { name: 'New room' }).click();
	await room(page).getByLabel('Name').fill('Studio');
	await room(page).getByLabel('Seats').fill('12');
	await ask(page, field(room(page)), 'Harbour');
	await closeSlowly(page);
	await page.keyboard.press('Enter');
	await expect(closing(location(page))).toHaveCount(1);
	await expect(field(room(page))).toHaveText('Harbour');
	await room(page).getByRole('button', { name: 'Create room' }).press('Enter');
	await expect(closing(room(page))).toHaveCount(1);
	await expect(page).toHaveURL(/\/rooms$/);
	await page.getByRole('button', { name: 'New room' }).press('Enter');
	await expect(closing(room(page))).toHaveCount(0);
	await expect(location(page)).toHaveCount(0);
	await expect(room(page).getByLabel('Name')).toHaveValue('');
	await expect(field(room(page))).toHaveText('Choose a location');
	await expect(note(page, 'room')).toHaveCount(0);
	await ask(page, field(room(page)), 'Quarry');
	await page.keyboard.press('Enter');
	await expect(field(room(page))).toHaveText('Quarry');
	await expect(page.locator('tbody tr')).toHaveText([/^Studio.*Harbour/]);
});

test('a second form opens again while the one before it closes', async ({ page }) => {
	await openAt(page, '/rooms/new');
	await field(room(page)).click();
	await row(page, 'New location').click();
	await expect(location(page).getByLabel('Name')).toBeFocused();
	await closeSlowly(page);
	await page.keyboard.press('Escape');
	await expect(closing(location(page))).toHaveCount(1);
	await ask(page, field(room(page)), 'Harbour');
	await expect(closing(location(page))).toHaveCount(0);
	await page.keyboard.press('Enter');
	await expect(field(room(page))).toHaveText('Harbour');
	await expect(room(page)).toBeVisible();
});

test('a field says that its second form is loading, and the form opens', async ({ page }) => {
	await openAt(page, '/rooms/new');
	const code = Promise.withResolvers<void>();
	await page.route(/\/assets\/new-form-.*\.js/, async (route) => {
		await code.promise;
		await route.fallback();
	});
	const loading = room(page).getByText('Loading the form...');
	await field(room(page)).click();
	await row(page, 'New location').click();
	await expect(loading).toBeVisible();
	code.resolve();
	await expect(location(page).getByLabel('Name')).toBeFocused();
	await expect(loading).toHaveCount(0);
});

test('a second form that does not arrive says so in its field, and opens on the next try', async ({
	page
}) => {
	await openAt(page, '/rooms/new');
	const code = /\/assets\/new-form-.*\.js/;
	await page.route(code, (route) => route.abort());
	const picker = field(room(page));
	const lost = room(page).getByText('The form did not arrive. Choose “New location” again.');
	await room(page).getByLabel('Name').fill('Studio');
	await picker.click();
	await row(page, 'New location').click();
	await expect(lost).toBeVisible();
	await page.unroute(code);
	await ask(page, picker, 'Harbour');
	await expect(lost).toHaveCount(0);
	await expect(room(page).getByLabel('Name')).toHaveValue('Studio');
});

const hold = async (page: Page, repeats: number) => {
	for (let nth = 0; nth <= repeats; nth += 1) {
		await page.keyboard.down('Enter');
		await page.waitForTimeout(nth === 0 ? 400 : 33);
	}
	await page.keyboard.up('Enter');
};

test('Enter held down opens the second form, and a new press sends it', async ({ page }) => {
	await openAt(page, '/rooms/new');
	await field(room(page)).click();
	await row(page, 'New location').click();
	await expect(location(page).getByLabel('Name')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(location(page)).toHaveCount(0);
	await field(room(page)).click();
	await page.keyboard.type('Harbour');
	await expect(row(page, 'New location “Harbour”')).toHaveAttribute('data-highlighted', '');
	await hold(page, 20);
	await expect(location(page).getByLabel('Name')).toBeFocused();
	expect(await page.evaluate(() => window.venue.sent())).toBe(0);
	await page.keyboard.press('Enter');
	await expect(field(room(page))).toHaveText('Harbour');
	expect(await page.evaluate(() => window.venue.sent())).toBe(1);
});

test('a slow answer takes one command, whatever is pressed', async ({ page }) => {
	await openAt(page, '/rooms/new');
	await ask(page, field(room(page)), 'Harbour');
	await page.evaluate(() => window.venue.close('creates'));
	for (let presses = 0; presses < 3; presses += 1) await page.keyboard.press('Enter');
	await page.keyboard.press('Escape');
	await expect(location(page)).toBeVisible();
	await page.evaluate(() => window.venue.open('creates'));
	await expect(location(page)).toHaveCount(0);
	await expect(field(room(page))).toHaveText('Harbour');
	expect(await page.evaluate(() => window.venue.sent())).toBe(1);
});

test('the keyboard reaches "Use …" after somebody else was faster', async ({ page }) => {
	await openAt(page, '/rooms/new');
	await ask(page, field(room(page)), 'Harbour');
	await page.evaluate(() => window.venue.add('port', 'Harbour'));
	await page.keyboard.press('Enter');
	const use = location(page).getByRole('button', { name: 'Use Harbour' });
	await tabTo(use);
	await page.keyboard.press('Enter');
	await expect(location(page)).toHaveCount(0);
	await expect(field(room(page))).toHaveText('Harbour');
	await expect(field(room(page))).toBeFocused();
});

for (const [holder, id, secret, person, text] of [
	['an archived location', 'port', false, undefined, 'An archived location has this name.'],
	['a location that the person may not see', 'port', true, '10', 'This name is taken.'],
	['an archived one that the person may not see', 'port', true, '10', 'This name is taken.']
] as const)
	test(`the name of ${holder} is refused without a way to it`, async ({ page }) => {
		await openAt(page, '/rooms/new', person);
		await ask(page, field(room(page)), 'Harbour');
		await page.evaluate(([id, secret]) => window.venue.add(id, 'Harbour', secret), [
			id,
			secret
		] as const);
		if (holder.includes('archived')) await page.evaluate((id) => window.venue.archive(id), id);
		await page.keyboard.press('Enter');
		await expect(location(page).getByRole('alert')).toHaveText(text);
		await expect(location(page).getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');
		await expect(page.getByRole('button', { name: /^Use / })).toHaveCount(0);
	});

const LOCATED = 'This name is taken in this location.';
const openHalls = async (page: Page) => {
	await openAt(page, '/events');
	await page.evaluate(() => window.venue.addHalls());
	await page.getByRole('link', { name: 'Rooms', exact: true }).click();
	return page.locator('[data-row=namesake]').filter({ visible: true });
};

test('a room that moves to its namesake stays, and the name says why', async ({ page }) => {
	const halls = await openHalls(page);
	await halls.getByRole('link', { name: 'Hall' }).click();
	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	const room = form(page, 'Edit Hall');
	await field(room).click();
	await row(page, 'Annex').click();
	await room.getByRole('button', { name: 'Save' }).click();
	await expect(room.getByRole('alert')).toHaveText(LOCATED);
	await expect(room.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');
	await expect(field(room)).not.toHaveAttribute('aria-invalid', 'true');
	await room.getByLabel('Name').fill('Studio');
	await room.getByRole('button', { name: 'Save' }).click();
	await expect(room).toHaveCount(0);
});

test('a location chosen in the list is held to the name of the room', async ({ page }) => {
	const halls = await openHalls(page);
	await halls.and(page.locator('[data-cell=locationId]')).focus();
	await page.keyboard.press('Enter');
	await row(page, 'Annex').click();
	await expect(page.getByText(LOCATED).filter({ visible: true }).first()).toBeVisible();
	expect(await page.evaluate(() => window.venue.locationOf('namesake'))).toBe('loft');
});

const tooltip = (page: Page) => page.locator('[data-slot=tooltip-content]');
const atLocation = async (page: Page) => {
	const cell = (await openHalls(page)).and(page.locator('[data-cell=locationId]'));
	return {
		cell,
		message: cell.getByRole('group', { name: 'Not saved' }),
		pencil: cell.getByRole('button', { name: 'Change "Location" of Hall', exact: true })
	};
};

test('a person with the keyboard sees the message at a cell alone', async ({ page }) => {
	const { cell, message, pencil } = await atLocation(page);
	await cell.focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowLeft');
	await expect(tooltip(page)).toContainText('Change "Location"');
	await page.keyboard.press('Enter');
	await expect(row(page, 'Annex')).toBeVisible();
	await page.keyboard.type('Annex');
	await page.keyboard.press('Enter');
	await expect(message).toContainText(LOCATED);
	await expect(cell).toBeFocused();
	await expect(pencil).toBeVisible();
	await expect(tooltip(page)).toHaveCount(0);
	await page.keyboard.press('ArrowUp');
	await expect(tooltip(page)).toContainText('Change "Location"');
	await expect(message).toBeVisible();
});

test('a person with the mouse on the pencil sees the message at the cell alone', async ({
	page
}) => {
	const { cell, message, pencil } = await atLocation(page);
	await cell.hover();
	await pencil.hover();
	await expect(tooltip(page)).toContainText('Change "Location"');
	await pencil.click();
	await row(page, 'Annex').click();
	await expect(message).toContainText(LOCATED);
	await cell.hover();
	await pencil.hover();
	await drawn(page);
	await expect(tooltip(page)).toHaveCount(0);
});

test('the message at a cell makes way for the preview of the name in it, and comes back', async ({
	page
}) => {
	const { cell, message } = await atLocation(page);
	await cell.focus();
	await page.keyboard.press('Enter');
	await row(page, 'Annex').click();
	await expect(message).toHaveCSS('opacity', '1');
	await cell.getByText('Annex', { exact: true }).hover();
	await expect(page.locator('[data-slot=preview-card-content]')).toContainText('Annex');
	await expect(message).toHaveCSS('opacity', '0');
	await page.getByRole('heading', { level: 1 }).hover();
	await expect(page.locator('[data-slot=preview-card-content]')).toHaveCount(0);
	await expect(message).toHaveCSS('opacity', '1');
});

test('a taken name is as red as a missing one, and its way out is not', async ({ page }) => {
	await openAt(page, '/rooms/new');
	await ask(page, field(room(page)), 'Harbour');
	const name = location(page).getByLabel('Name');
	const alert = location(page).getByRole('alert');
	await name.fill('');
	await page.keyboard.press('Enter');
	await expect(alert).toHaveText('Enter a name.');
	const red = await alert.evaluate((node) => getComputedStyle(node).color);
	await page.evaluate(() => window.venue.add('port', 'Harbour'));
	await name.fill('Harbour');
	await page.keyboard.press('Enter');
	await expect(alert).toHaveText('Harbour exists already.');
	await expect(alert).toHaveCSS('color', red);
	await expect(location(page).getByRole('button', { name: 'Use Harbour' })).not.toHaveCSS(
		'color',
		red
	);
});

import { expect, type Page } from '@playwright/test';
import { atNow, block } from './calendar.ts';
import { openBoard, test } from './demo.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const main = (page: Page) => page.getByRole('main');
const toast = (page: Page) => page.locator('[data-slot=toast]:not([data-ending-style])');
const undo = (page: Page) => toast(page).getByRole('button', { name: 'Undo' });
const back = (page: Page) => page.getByRole('button', { name: /^Go back to this/ });
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Go back to / });

const pick = async (page: Page, field: RegExp, option: string) => {
	await page.getByRole('dialog').getByRole('combobox', { name: field }).click();
	await page.getByRole('option', { name: option, exact: true }).click();
	await expect(page.getByRole('option')).toHaveCount(0);
};
const openWorkshop = (page: Page, path: string) => openBoard(page, path, 'e2e/workshop.html');

const form = (page: Page) => page.getByRole('dialog').first();
const inForm = (page: Page, name: RegExp) => form(page).getByRole('combobox', { name });
const driveIs = (page: Page, value: string) =>
	expect(form(page).getByRole('textbox', { name: 'Drive' })).toHaveValue(value);
const battery = (page: Page) => inForm(page, /^Battery/);
const option = (page: Page, name: string) => page.getByRole('option', { name, exact: true });
const lastSent = (page: Page) => page.evaluate(async () => (await window.workshop.sent()).at(-1));
const edit = async (page: Page) => {
	await openWorkshop(page, '/jobs/belt/edit');
	await expect(inForm(page, /^Machine/)).toBeVisible();
};

test('a chosen machine shows its drive, and the battery appears and is needed', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/new');
	await form(page).getByLabel('Name').fill('New chuck');
	await expect(form(page).getByText('Drive', { exact: true })).toHaveCount(0);
	await expect(battery(page)).toHaveCount(0);
	await expect(inForm(page, /^Pack/)).toBeDisabled();
	await expect(inForm(page, /^Pack/)).toHaveText('Choose a machine first');
	await pick(page, /^Machine/, 'Drill');
	await driveIs(page, 'Electric');
	await expect(form(page).getByText('Follows from Machine.')).toHaveCount(2);
	await expect(page.getByText('Battery can be filled in now.')).toHaveRole('status');
	await button(page, 'Create job').click();
	await expect(page.getByRole('alert')).toHaveText(['Choose a battery.']);
	await expect(page.getByRole('combobox', { name: /^Battery/ })).toBeFocused();
	await pick(page, /^Battery/, 'Full');
	await button(page, 'Create job').click();
	await expect(toast(page)).toContainText('New chuck created');
	expect(await lastSent(page)).toEqual({
		id: expect.any(String),
		name: 'New chuck',
		machineId: 'drill',
		battery: 'full'
	});
});

test('another machine takes the battery away, and says before the save that it will be emptied', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await page.evaluate(() => window.workshop.change({ machineId: 'drill', battery: 'half' }));
	await button(page, 'Edit').click();
	await expect(battery(page)).toHaveText('Half full');
	await page.evaluate(() => window.workshop.hold());
	await pick(page, /^Machine/, 'Mower');
	await expect(inForm(page, /^Machine/)).toHaveText('Mower');
	await expect(battery(page)).toHaveText('Half full');
	await driveIs(page, 'Electric');
	await page.evaluate(() => window.workshop.answer());
	await expect(battery(page)).toHaveCount(0);
	await driveIs(page, 'Fuel');
	await expect(inForm(page, /^Machine/)).toHaveAccessibleDescription(
		'Was Drill. Saving will empty Battery.'
	);
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('New belt saved');
	await expect(main(page)).toContainText('Fuel');
	expect(await page.evaluate(() => window.workshop.stored())).toMatchObject({
		machineId: 'mower',
		drive: 'fuel',
		battery: null
	});
});

test('a save waits for the drive of the chosen machine', async ({ page }) => {
	await edit(page);
	await page.evaluate(() => window.workshop.hold());
	await pick(page, /^Machine/, 'Drill');
	await button(page, 'Save').click();
	await expect(battery(page)).toHaveCount(0);
	expect(await lastSent(page)).toBeUndefined();
	await page.evaluate(() => window.workshop.answer());
	await expect(page.getByRole('alert')).toHaveText(['Choose a battery.']);
	expect(await lastSent(page)).toBeUndefined();
});

test('a save waits for the price of the chosen machine when no list follows it', async ({
	page
}) => {
	await openWorkshop(page, '/turns/cut/edit');
	await expect(inForm(page, /^Machine/)).toHaveText('Table saw');
	await page.evaluate(() => window.workshop.hold());
	await pick(page, /^Machine/, 'Drill');
	await button(page, 'Save').click();
	await form(page).getByLabel('Name').fill('Second cut');
	await page.evaluate(() => window.workshop.answer());
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('Second cut saved');
	expect(await page.evaluate(() => window.workshop.sent())).toEqual([
		expect.objectContaining({ changes: { name: 'Second cut', machineId: 'drill' } })
	]);
});

test('an answer that fails shows the battery, and the server decides', async ({ page }) => {
	await edit(page);
	await page.evaluate(() => window.workshop.lose());
	await pick(page, /^Machine/, 'Drill');
	await expect(battery(page)).toBeVisible();
	await expect(form(page).getByText('Follows from Machine.')).toHaveCount(0);
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText(['Choose a battery.']);
	await expect(page.getByRole('combobox', { name: /^Battery/ })).toBeFocused();
	await pick(page, /^Battery/, 'Full');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('New belt saved');
	await expect(main(page)).toContainText('Electric');
});

test('a list that follows the drive offers what fits the chosen machine', async ({ page }) => {
	await edit(page);
	const packs = inForm(page, /^Pack/);
	await page.evaluate(() => window.workshop.hold());
	await pick(page, /^Machine/, 'Drill');
	await expect(packs).toBeDisabled();
	await expect(packs).toHaveText('Loading...');
	await page.evaluate(() => window.workshop.answer());
	await expect(packs).toBeEnabled();
	await expect(packs).toHaveText('Choose a pack');
	await packs.click();
	await expect(option(page, 'Cell')).toBeVisible();
	await expect(option(page, 'Can')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await pick(page, /^Machine/, 'Mower');
	await pick(page, /^Pack/, 'Can');
	await page.evaluate(() => window.workshop.hold());
	await pick(page, /^Machine/, 'Drill');
	await expect(inForm(page, /^Machine/)).toHaveText('Drill');
	await expect(packs).toHaveText('Can');
	await page.evaluate(() => window.workshop.answer());
	await expect(packs).toHaveText('Choose a pack');
	await pick(page, /^Pack/, 'Cell');
	await pick(page, /^Battery/, 'Full');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('New belt saved');
	await expect(main(page)).toContainText('Cell');
	await expect(main(page)).toContainText('Electric');
});

test('a list without a machine is closed and empty', async ({ page }) => {
	await edit(page);
	const packs = inForm(page, /^Pack/);
	const isClosed = async () => {
		await expect(packs).toBeDisabled();
		await expect(packs).toHaveText('Choose a machine first');
	};
	await pick(page, /^Pack/, 'Can');
	await pick(page, /^Machine/, 'None');
	await isClosed();
	await pick(page, /^Machine/, 'Mower');
	await expect(packs).toHaveText('Can');
	await pick(page, /^Machine/, 'Drill');
	await expect(packs).toHaveText('Choose a pack');
	await pick(page, /^Machine/, 'None');
	await isClosed();
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('New belt saved');
	expect(await lastSent(page)).toMatchObject({ changes: { machineId: null } });
	expect(await page.evaluate(() => window.workshop.stored())).toMatchObject({
		machineId: null,
		packId: null
	});
});

const editWithRename = async (page: Page) => {
	await openWorkshop(page, '/jobs/belt');
	await page.evaluate(() => window.workshop.change({ packId: 'can' }));
	await button(page, 'Edit').click();
	await expect(inForm(page, /^Pack/)).toHaveText('Can');
	await form(page).getByLabel('Name').fill('Mine');
	await page.evaluate(() => window.workshop.change({ name: 'Theirs' }));
	await expect(form(page).getByText('Was Theirs')).toBeVisible();
	await pick(page, /^Machine/, 'Drill');
	await driveIs(page, 'Electric');
};

test('a list follows the chosen machine after somebody else renamed the job', async ({ page }) => {
	await editWithRename(page);
	const packs = inForm(page, /^Pack/);
	await expect(packs).toHaveText('Choose a pack');
	await packs.click();
	await expect(option(page, 'Cell')).toBeVisible();
	await expect(option(page, 'Can')).toHaveCount(0);
});

test('a new pack takes the drive of the chosen machine after somebody else renamed the job', async ({
	page
}) => {
	await editWithRename(page);
	await pick(page, /^Pack/, 'New pack');
	await expect(
		page
			.getByRole('dialog')
			.last()
			.getByRole('combobox', { name: /^Drive/ })
	).toHaveText('Electric');
});

test('a list of free shops follows the drive of the chosen machine', async ({ page }) => {
	await openWorkshop(page, '/displays/new');
	const shops = inForm(page, /^Shop/);
	const offered = page.getByRole('option', { name: /^(North|South|West) shop$/ });
	await expect(shops).toBeDisabled();
	await expect(shops).toHaveText('Choose a machine first');
	await pick(page, /^Machine/, 'Mower');
	await shops.click();
	await expect(offered).toHaveText(['North shop', 'South shop', 'West shop']);
	await option(page, 'North shop').click();
	await pick(page, /^Machine/, 'Drill');
	await expect(shops).toHaveText('Choose a shop');
	await shops.click();
	await expect(offered).toHaveText(['South shop', 'West shop']);
	await option(page, 'West shop').click();
	await form(page).getByLabel('Name').fill('Entrance');
	await button(page, 'Create display').click();
	await expect(toast(page)).toContainText('Entrance created');
	await expect(main(page)).toContainText('West shop');
	await openWorkshop(page, '/displays/window/edit');
	await inForm(page, /^Shop/).click();
	await expect(offered).toHaveText(['North shop', 'South shop', 'West shop']);
});

test('a new pack takes the drive of the chosen machine', async ({ page }) => {
	await edit(page);
	const chosen = page
		.getByRole('dialog')
		.last()
		.getByRole('combobox', { name: /^Drive/ });
	await pick(page, /^Pack/, 'New pack');
	await expect(chosen).toHaveText('Fuel');
	await page.keyboard.press('Escape');
	await expect(chosen).toHaveCount(0);
	await pick(page, /^Machine/, 'Drill');
	await pick(page, /^Pack/, 'New pack');
	await expect(chosen).toHaveText('Electric');
});

test('the drive of the form is no change by itself', async ({ page }) => {
	await edit(page);
	await pick(page, /^Machine/, 'Drill');
	await driveIs(page, 'Electric');
	await expect(page.getByText('1 unsaved change')).toBeVisible();
	await pick(page, /^Machine/, 'Mower');
	await driveIs(page, 'Fuel');
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	await pick(page, /^Machine/, 'Table saw');
	await pick(page, /^Battery/, 'Full');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('New belt saved');
	expect(await lastSent(page)).toEqual({
		id: 'belt',
		revision: 1,
		changes: { machineId: 'saw', battery: 'full' }
	});
});

const rename = async (page: Page) => {
	await openWorkshop(page, '/jobs/belt');
	await button(page, 'Edit').click();
	await page.getByRole('dialog').getByLabel('Name').fill('Old belt');
	await button(page, 'Save').click();
	await expect(undo(page)).toBeVisible();
};

test('Undo brings a name back, and is absent after another machine', async ({ page }) => {
	await rename(page);
	await undo(page).click();
	await expect(page.getByRole('heading', { level: 1, name: 'New belt' })).toBeVisible();
	await button(page, 'Edit').click();
	await pick(page, /^Machine/, 'Drill');
	await pick(page, /^Battery/, 'Full');
	await button(page, 'Save').click();
	await expect(main(page)).toContainText('Electric');
	await expect(toast(page)).toHaveText('New belt saved');
});

test('a removed loan has no Undo, because a new one takes the price of today', async ({ page }) => {
	await rename(page);
	await page.getByRole('link', { name: 'Machines' }).click();
	await page.getByRole('link', { name: 'Table saw' }).click();
	await page
		.getByRole('region', { name: 'History' })
		.getByRole('link', { name: 'North shop' })
		.click();
	await button(page, 'Remove loan').click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove loan' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Loans' })).toBeVisible();
	await expect(toast(page)).toHaveText('North shop, Table saw removed');
});

test('a turn that moves to another machine in the calendar has no Undo', async ({ page }) => {
	await atNow(page);
	await openWorkshop(page, '/turns/calendar?view=day&day=2026-12-28');
	const cut = block(page, /^First cut/);
	await cut.focus();
	for (const key of ['Space', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
	await expect(toast(page)).toContainText('Moved to');
	await expect(undo(page)).toBeVisible();
	await expect(cut).toHaveAccessibleName(/^First cut, Table saw, /);
	await cut.focus();
	for (const key of ['Space', 'ArrowLeft', 'Enter']) await page.keyboard.press(key);
	await expect(cut).toHaveAccessibleName(/^First cut, Mower, /);
	await expect(toast(page)).toHaveText(/^Moved to .*, Mower$/);
});

const FOLLOWS = 'Drive and Hourly will follow Machine, with the values of today.';

test('"Go back to this" says that the drive will follow while the machine has its tick', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await expect(back(page)).toHaveCount(0);
	await page.evaluate(() =>
		window.workshop.change({ machineId: 'drill', battery: 'full', name: 'Bit' })
	);
	await back(page).click();
	await expect(dialog(page).getByText(FOLLOWS)).toBeVisible();
	const machine = dialog(page).getByRole('checkbox', { name: 'Machine' });
	await machine.click();
	await expect(machine).not.toBeChecked();
	await expect(dialog(page).getByText(FOLLOWS)).toHaveCount(0);
	await machine.click();
	await button(page, 'Bring back 3 values').click();
	await expect(dialog(page)).toHaveCount(0);
	await expect(main(page)).toContainText('Fuel');
});

test('"Go back to this" says nothing of the drive when the machine is archived', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await page.evaluate(() =>
		window.workshop
			.change({ machineId: 'drill', battery: 'full', name: 'Bit' })
			.then(() => window.workshop.archive('mower'))
	);
	await back(page).click();
	await expect(dialog(page).getByRole('group', { name: 'Machine' })).toBeVisible();
	await expect(dialog(page).getByText(/will follow/)).toHaveCount(0);
});

test('"Go back to this" brings an electric machine back with its battery', async ({ page }) => {
	await openWorkshop(page, '/jobs/belt');
	await page.evaluate(() =>
		window.workshop
			.change({ machineId: 'drill', battery: 'half' })
			.then(() => window.workshop.change({ machineId: 'mower' }))
	);
	await expect(back(page)).toHaveCount(2);
	await back(page).first().click();
	await expect(dialog(page).getByText(FOLLOWS)).toBeVisible();
	await button(page, 'Bring back 2 values').click();
	await expect(dialog(page)).toHaveCount(0);
	await expect(main(page)).toContainText('Electric');
	await expect(main(page)).toContainText('Half full');
});

test('"Go back to this" says nothing of the drive when the job had no machine', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await page.evaluate(() =>
		window.workshop
			.change({ machineId: null })
			.then(() => window.workshop.change({ machineId: 'drill', battery: 'half' }))
	);
	await expect(back(page)).toHaveCount(2);
	await back(page).first().click();
	await expect(dialog(page).getByRole('checkbox', { name: 'Machine' })).toBeVisible();
	await expect(dialog(page).getByText(/will follow/)).toHaveCount(0);
});

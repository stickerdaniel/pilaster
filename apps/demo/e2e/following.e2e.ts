import { expect, type Page } from '@playwright/test';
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
};
const openWorkshop = (page: Page, path: string) => openBoard(page, path, 'e2e/workshop.html');

test('a job is made and changed while its form knows nothing of the drive', async ({ page }) => {
	await openWorkshop(page, '/jobs/new');
	const form = page.getByRole('dialog');
	await form.getByLabel('Name').fill('New chuck');
	await pick(page, /^Machine/, 'Drill');
	await pick(page, /^Battery/, 'Full');
	await expect(form.getByText('Drive')).toHaveCount(0);
	await form.getByRole('button', { name: 'Create' }).click();
	await expect(form).toHaveCount(0);
	await page
		.getByRole('row', { name: /New chuck/ })
		.getByRole('link', { name: 'New chuck' })
		.click();
	await expect(main(page)).toContainText('Electric');
	await expect(main(page)).toContainText('Full');

	await button(page, 'Edit').click();
	await expect(form.getByText('Drive')).toHaveCount(0);
	await pick(page, /^Machine/, 'Mower');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('New chuck saved');
	await expect(main(page)).toContainText('Fuel');
});

test('a job offers the packs of its drive, and all of them once it has another machine', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await button(page, 'Edit').click();
	const packs = page.getByRole('dialog').getByRole('combobox', { name: /^Pack/ });
	const cell = page.getByRole('option', { name: 'Cell', exact: true });
	await packs.click();
	await expect(page.getByRole('option', { name: 'Can', exact: true })).toBeVisible();
	await expect(cell).toHaveCount(0);
	await page.keyboard.press('Escape');
	await pick(page, /^Machine/, 'Drill');
	await packs.click();
	await cell.click();
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('New belt saved');
	await expect(main(page)).toContainText('Cell');
	await expect(main(page)).toContainText('Electric');
});

test('a new pack takes the drive of the job until the job has another machine', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await button(page, 'Edit').click();
	const drive = page
		.getByRole('dialog')
		.last()
		.getByRole('combobox', { name: /^Drive/ });
	await pick(page, /^Pack/, 'New pack');
	await expect(drive).toHaveText('Fuel');
	await page.keyboard.press('Escape');
	await expect(drive).toHaveCount(0);
	await pick(page, /^Machine/, 'Drill');
	await pick(page, /^Pack/, 'New pack');
	await expect(drive).toHaveText('Choose a drive');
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

const FOLLOWS = 'Drive and Hourly will follow Machine, with the values of today.';

test('"Go back to this" says that the drive will follow while the machine has its tick', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await expect(back(page)).toHaveCount(0);
	await page.evaluate(() => window.workshop.change({ machineId: 'drill', name: 'Bit' }));
	await back(page).click();
	await expect(dialog(page).getByText(FOLLOWS)).toBeVisible();
	const machine = dialog(page).getByRole('checkbox', { name: 'Machine' });
	await machine.click();
	await expect(machine).not.toBeChecked();
	await expect(dialog(page).getByText(FOLLOWS)).toHaveCount(0);
	await machine.click();
	await button(page, 'Bring back 2 values').click();
	await expect(dialog(page)).toHaveCount(0);
	await expect(main(page)).toContainText('Fuel');
});

test('"Go back to this" says nothing of the drive when the machine is archived', async ({
	page
}) => {
	await openWorkshop(page, '/jobs/belt');
	await page.evaluate(() =>
		window.workshop
			.change({ machineId: 'drill', name: 'Bit' })
			.then(() => window.workshop.archive('mower'))
	);
	await back(page).click();
	await expect(dialog(page).getByRole('group', { name: 'Machine' })).toBeVisible();
	await expect(dialog(page).getByText(/will follow/)).toHaveCount(0);
});

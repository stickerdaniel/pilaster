import { expect, type Page } from '@playwright/test';
import { dialogIn, openBoard, test } from './demo.ts';

const open = (page: Page, path: string) => openBoard(page, path, 'e2e/workshop.html');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('dialog').first();
const input = (page: Page, name: string) =>
	form(page)
		.locator('input')
		.and(page.getByLabel(new RegExp(`^${name}`)));
const choice = (page: Page, name: string) =>
	form(page).getByRole('combobox', { name: new RegExp(`^${name}`) });
const kind = (page: Page) => choice(page, 'Kind');
const pick = async (page: Page, name: string, among = 'Kind') => {
	await choice(page, among).click();
	await page.getByRole('option', { name, exact: true }).click();
	await expect(page.getByRole('option')).toHaveCount(0);
	await expect(choice(page, among)).toHaveText(name);
};
const clear = async (page: Page) => {
	await kind(page).click();
	await page.getByRole('option', { name: 'None', exact: true }).click();
	await expect(page.getByRole('option')).toHaveCount(0);
	await expect(kind(page)).toHaveText('Choose a kind');
};
const asked = (page: Page) => page.evaluate(() => window.workshop.asked());
const lastSent = (page: Page) => page.evaluate(async () => (await window.workshop.sent()).at(-1));
const expectDrafts = async (page: Page, drafts: Readonly<Record<string, string>>) => {
	for (const [name, draft] of Object.entries(drafts))
		await expect(input(page, name)).toHaveValue(draft);
};
const toast = (page: Page) => page.locator('[data-slot=toast]:not([data-ending-style])');

test('a chosen kind fills in its longest time, with one question to the server', async ({
	page
}) => {
	await open(page, '/rentals/new');
	await input(page, 'Name').fill('Harbour');
	expect(await asked(page)).toEqual([]);
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await expect(input(page, 'Price')).toHaveValue('5');
	expect(await asked(page)).toEqual(['bike']);
	await button(page, 'Create rental').click();
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'bike', longest: 240, price: 5 });
	expect(await asked(page)).toEqual(['bike']);
});

test('another kind replaces the time that the first one brought, and leaves a typed one', async ({
	page
}) => {
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await input(page, 'Price').fill('7');
	await clear(page);
	await expect(input(page, 'Longest')).toHaveValue('240');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await expect(input(page, 'Price')).toHaveValue('7');
	await pick(page, 'Cart');
	await expect(input(page, 'Longest')).toHaveValue('');
	await expect(input(page, 'Price')).toHaveValue('7');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await pick(page, 'Ship');
	await expect(input(page, 'Longest')).toHaveValue('');
});

test('the answer for the first kind is dropped after a second choice', async ({ page }) => {
	await open(page, '/rentals/new');
	await page.evaluate(() => window.workshop.hold());
	await pick(page, 'Bike');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('');
	await input(page, 'Longest').evaluate((element) => {
		const seen: string[] = [];
		Object.assign(window, { seen });
		const look = () => {
			const { value } = element as HTMLInputElement;
			if (seen.at(-1) !== value) seen.push(value);
			requestAnimationFrame(look);
		};
		look();
	});
	await page.evaluate(() => window.workshop.answer());
	await expect(input(page, 'Longest')).toHaveValue('90');
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen))
		.toEqual(['', '90']);
});

test('a kind that decides about another field fills in both', async ({ page }) => {
	await open(page, '/rentals/new');
	await expect(input(page, 'Deposit')).toHaveCount(0);
	await pick(page, 'Boat');
	await expect(form(page).getByRole('combobox', { name: /^Paid/ })).toHaveText('Later');
	await expect(input(page, 'Deposit')).toHaveValue('20');
});

test('the end follows the start until somebody types an end', async ({ page }) => {
	await open(page, '/rentals/new');
	await input(page, 'Start').fill('2027-01-05T09:00');
	await expect(input(page, 'End')).toHaveValue('2027-01-05T10:00');
	await input(page, 'Start').fill('2027-01-05T11:00');
	await expect(input(page, 'End')).toHaveValue('2027-01-05T12:00');
	await input(page, 'End').fill('2027-01-05T18:00');
	await input(page, 'Start').fill('2027-01-05T13:00');
	await expect(input(page, 'End')).toHaveValue('2027-01-05T18:00');
});

test('a price that the kind brought and the hours give a total', async ({ page }) => {
	await open(page, '/rentals/new');
	await input(page, 'Hours').fill('3');
	await expect(input(page, 'Total')).toHaveValue('');
	await pick(page, 'Boat');
	await expect(input(page, 'Total')).toHaveValue('60');
	await input(page, 'Hours').fill('4');
	await expect(input(page, 'Total')).toHaveValue('80');
	await pick(page, 'Bike');
	await expect(input(page, 'Total')).toHaveValue('20');
});

test('a rental from the page of a kind starts with the values of this kind', async ({ page }) => {
	await open(page, '/kinds/boat');
	await button(page, 'New rental').click();
	await expect(kind(page)).toHaveText('Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await expect(input(page, 'Price')).toHaveValue('20');
	expect(new Set(await asked(page))).toEqual(new Set(['boat']));
	await page.keyboard.press('Escape');
	await expect(dialogIn(page)).toHaveCount(0);
	await button(page, 'New rental').click();
	await input(page, 'Name').fill('Lake');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await button(page, 'Create rental').click();
	await expect(toast(page)).toContainText('Lake created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'boat', longest: 90, price: 20 });
});

test('a save waits for the values of a kind, and goes on when the answer fails', async ({
	page
}) => {
	await open(page, '/rentals/new');
	await input(page, 'Name').fill('Harbour');
	await page.evaluate(() => window.workshop.hold());
	await pick(page, 'Bike');
	await button(page, 'Create rental').click();
	await expect(form(page)).toBeVisible();
	expect(await lastSent(page)).toBeUndefined();
	await page.evaluate(() => window.workshop.answer());
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'bike', longest: 240 });
	await page.evaluate(() => window.workshop.lose());
	await open(page, '/rentals/new');
	await page.evaluate(() => window.workshop.lose());
	await input(page, 'Name').fill('Lake');
	await pick(page, 'Boat');
	await button(page, 'Create rental').click();
	await expect(toast(page)).toContainText('Lake created');
	expect(await lastSent(page)).not.toMatchObject({ longest: 90 });
});

test('a time that comes into use gets its suggestion', async ({ page }) => {
	const limited = form(page).getByRole('checkbox', { name: 'Is limited' });
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await expect(input(page, 'Limit')).toHaveCount(0);
	await limited.click();
	await expect(input(page, 'Limit')).toHaveValue('240');
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await expect(input(page, 'Longest')).toHaveValue('240');
	await clear(page);
	await limited.click();
	await expect(input(page, 'Limit')).toHaveValue('');
	await open(page, '/rentals/tour/edit');
	await limited.click();
	await expect(input(page, 'Limit')).toHaveValue('240');
});

test('a stored time stays in "Edit" when the kind changes', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await pick(page, 'Boat');
	await expect(input(page, 'Price')).toHaveValue('20');
	await expect(input(page, 'Longest')).toHaveValue('60');
	await pick(page, 'Bike');
	await expect(input(page, 'Price')).toHaveValue('5');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('City tour saved');
	expect(await lastSent(page)).toEqual({
		id: 'tour',
		revision: 1,
		changes: { price: 5, paid: 'now', due: 5 }
	});
});

test('a price that somebody else saves meanwhile takes the place of a suggestion', async ({
	page
}) => {
	await open(page, '/rentals/tour/edit');
	await pick(page, 'Boat');
	await input(page, 'Hours').fill('3');
	await expect(input(page, 'Total')).toHaveValue('60');
	await page.evaluate(() => window.workshop.changeRental({ price: 99, name: 'Night tour' }));
	await expect(input(page, 'Name')).toHaveValue('Night tour');
	await expect(input(page, 'Price')).toHaveValue('99');
	await expect(input(page, 'Hours')).toHaveValue('3');
	await expect(input(page, 'Total')).toHaveValue('297');
	await pick(page, 'Cart');
	await expect(form(page).getByRole('combobox', { name: /^Paid/ })).toHaveText('Now');
	await expect(input(page, 'Price')).toHaveValue('99');
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('saved');
	expect(await lastSent(page)).toEqual({
		id: 'tour',
		revision: 1,
		changes: { kindId: 'cart', hours: 3, total: 297, paid: 'now', due: 99 }
	});
});

test('a suggestion like the stored price stays one after somebody else saves', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await page.evaluate(() => window.workshop.changeRental({ price: 20 }));
	await expect(input(page, 'Price')).toHaveValue('20');
	await input(page, 'Price').fill('');
	await pick(page, 'Boat');
	await expect(input(page, 'Price')).toHaveValue('20');
	await page.evaluate(() => window.workshop.changeRental({ name: 'Night tour' }));
	await expect(input(page, 'Name')).toHaveValue('Night tour');
	await pick(page, 'Bike');
	await expect(input(page, 'Price')).toHaveValue('5');
});

test('a kind that somebody else saves meanwhile gives the suggestion', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await form(page).getByRole('checkbox', { name: 'Is limited' }).click();
	await expect(input(page, 'Limit')).toHaveValue('240');
	await page.evaluate(() => window.workshop.changeRental({ kindId: 'boat' }));
	await expect(kind(page)).toHaveText('Boat');
	await expect(input(page, 'Limit')).toHaveValue('90');
	await expect(input(page, 'Longest')).toHaveValue('60');
	await expect(input(page, 'Price')).toHaveValue('');
});

test('no kind leaves a value as it is, and brings none back', async ({ page }) => {
	await open(page, '/rentals/new');
	await pick(page, 'Bike');
	await pick(page, 'Boat');
	await expect(input(page, 'Longest')).toHaveValue('90');
	await input(page, 'Price').fill('');
	await clear(page);
	await expect(input(page, 'Longest')).toHaveValue('90');
	await input(page, 'Hours').fill('2');
	await expect(input(page, 'Price')).toHaveValue('');
	await expect(input(page, 'Total')).toHaveValue('');
});

for (const [shape, viewport] of [
	['a wide window', { width: 1440, height: 900 }],
	['a phone', { width: 390, height: 844 }]
] as const)
	test(`a total follows the price and the hours of another kind, on ${shape}`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await open(page, '/deals/new');
		await input(page, 'Name').fill('Harbour');
		await pick(page, 'Bike');
		await expectDrafts(page, { Longest: '240', Hours: '4', Price: '5', Total: '20' });
		await pick(page, 'Van');
		await expectDrafts(page, { Longest: '60', Hours: '1', Price: '20', Total: '20' });
		await pick(page, 'Boat');
		await expectDrafts(page, { Longest: '90', Hours: '2', Price: '20', Total: '40' });
		await button(page, 'Create deal').click();
		await expect(toast(page)).toContainText('Harbour created');
		expect(await lastSent(page)).toMatchObject({ longest: 90, hours: 2, price: 20, total: 40 });
	});

test('the hours follow an end that follows the start', async ({ page }) => {
	await open(page, '/trips/new');
	await input(page, 'Name').fill('Harbour');
	await input(page, 'Start').fill('2027-01-05T09:00');
	await expectDrafts(page, { End: '2027-01-05T10:00', Hours: '1' });
	await input(page, 'Start').fill('2027-01-05T11:00');
	await expectDrafts(page, { End: '2027-01-05T12:00', Hours: '1' });
	await button(page, 'Create trip').click();
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({ hours: 1 });
});

test('two functions that read each other come to an end', async ({ page }) => {
	await open(page, '/deals/new');
	await pick(page, 'Bike');
	await expectDrafts(page, { Out: '240', Back: '0' });
	await input(page, 'Out').fill('100');
	await expectDrafts(page, { Out: '100', Back: '140' });
	await expect(input(page, 'Most')).not.toHaveValue('');
	const [more, most] = [
		await input(page, 'More').inputValue(),
		await input(page, 'Most').inputValue()
	];
	await input(page, 'Name').fill('Harbour');
	await expect(input(page, 'Name')).toHaveValue('Harbour');
	await expectDrafts(page, { Out: '100', Back: '140', More: more, Most: most });
});

test('a function without an answer empties its suggestion and leaves a typed value', async ({
	page
}) => {
	await open(page, '/deals/new');
	await input(page, 'Name').fill('Harbour');
	await pick(page, 'Bike');
	await expectDrafts(page, { Hours: '4', Total: '20' });
	await pick(page, 'Cart');
	await expectDrafts(page, { Longest: '', Hours: '', Price: '3', Total: '' });
	await pick(page, 'Bike');
	await expectDrafts(page, { Hours: '4', Total: '20' });
	await input(page, 'Price').fill('');
	await expect(input(page, 'Total')).toHaveValue('');
	await input(page, 'Hours').fill('7');
	await page.evaluate(() => window.workshop.lose());
	await pick(page, 'Boat');
	await expectDrafts(page, { Longest: '', Hours: '7', Price: '', Total: '' });
	await button(page, 'Create deal').click();
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({
		kindId: 'boat',
		longest: null,
		hours: 7,
		total: null
	});
});

test('a failed answer empties what a function made from the former kind', async ({ page }) => {
	await open(page, '/deals/new');
	await pick(page, 'Bike');
	await expectDrafts(page, { Hours: '4', Total: '20' });
	await page.evaluate(() => window.workshop.lose());
	await pick(page, 'Boat');
	await expectDrafts(page, { Longest: '', Hours: '', Price: '', Total: '' });
});

test('a function reads the field that the server copies from the kind', async ({ page }) => {
	await open(page, '/deals/new');
	await pick(page, 'Boat');
	await expect(input(page, 'Remark')).toHaveValue('Collect later');
	await pick(page, 'Bike');
	await expect(input(page, 'Price')).toHaveValue('5');
	await expect(input(page, 'Remark')).toHaveValue('');
});

test('a deal from the page of a kind starts with what the functions make of it', async ({
	page
}) => {
	await open(page, '/kinds/boat');
	await button(page, 'New deal').click();
	await expectDrafts(page, { Code: 'boat-1', Total: '40', Remark: 'Collect later' });
	await input(page, 'Name').fill('Harbour');
	await form(page).getByLabel('Create another').click();
	await button(page, 'Create deal').click();
	await expect(toast(page)).toContainText('Harbour created');
	await expect(input(page, 'Name')).toHaveValue('');
	await expectDrafts(page, { Code: 'boat-1', Total: '40', Remark: 'Collect later' });
	await pick(page, 'Bike');
	await expectDrafts(page, { Code: 'bike-1', Total: '20', Remark: '' });
});

test('a copy fills in what its original lacks, and "Edit" leaves it empty', async ({ page }) => {
	await open(page, '/rentals/new?copy-of=ferry');
	await expectDrafts(page, { Price: '20', Hours: '2', Total: '40' });
	await expect(input(page, 'End')).not.toHaveValue('');
	await input(page, 'Hours').fill('3');
	await expect(input(page, 'Total')).toHaveValue('60');
	await open(page, '/rentals/ferry/edit');
	await expectDrafts(page, { Price: '20', Hours: '2', Total: '', End: '' });
	await input(page, 'Hours').fill('3');
	await expect(input(page, 'Total')).toHaveValue('60');
});

test('a kind made in the form replaces the values of the former kind', async ({ page }) => {
	await open(page, '/deals/new');
	await pick(page, 'Bike');
	await expect(input(page, 'Total')).toHaveValue('20');
	await kind(page).click();
	await page.keyboard.type('Sledge');
	await page.getByRole('option', { name: /^New kind/ }).click();
	const inner = page.getByRole('dialog', { name: 'New kind' });
	await inner.getByLabel(/^Longest/).fill('180');
	await inner.getByLabel(/^Price/).fill('11');
	await inner.getByRole('combobox', { name: /^Paid/ }).click();
	await page.getByRole('option', { name: 'Now', exact: true }).click();
	await button(page, 'Create kind').click();
	await expect(inner).toHaveCount(0);
	await expectDrafts(page, { Longest: '180', Hours: '3', Price: '11', Total: '33' });
});

test('"More options" takes the suggestions along as suggestions', async ({ page }) => {
	await open(page, '/trips/calendar?view=day&day=2027-01-05');
	await button(page, 'New trip').click();
	await input(page, 'Name').fill('Harbour');
	await pick(page, 'Bike');
	await expectDrafts(page, { Hours: '1', Price: '5' });
	await button(page, 'More options').click();
	await expect(button(page, 'More options')).toHaveCount(0);
	await expectDrafts(page, { Name: 'Harbour', Hours: '1', Price: '5' });
	await pick(page, 'Boat');
	await expect(input(page, 'Price')).toHaveValue('20');
	await button(page, 'Create trip').click();
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'boat', hours: 1, price: 20 });
});

test('"More options" leaves an emptied price empty, and a typed one as it is', async ({ page }) => {
	await open(page, '/trips/calendar?view=day&day=2027-01-05');
	await button(page, 'New trip').click();
	await pick(page, 'Bike');
	await input(page, 'Hours').fill('6');
	await input(page, 'Price').fill('');
	await expect(input(page, 'Price')).toHaveValue('');
	await button(page, 'More options').click();
	await expect(button(page, 'More options')).toHaveCount(0);
	await expectDrafts(page, { Hours: '6', Price: '' });
	await input(page, 'Name').fill('Harbour');
	await expectDrafts(page, { Hours: '6', Price: '' });
	await pick(page, 'Boat');
	await expectDrafts(page, { Hours: '6', Price: '20' });
});

test('"More options" leaves an emptied note empty that follows a copied field', async ({
	page
}) => {
	await open(page, '/trips/calendar?view=day&day=2027-01-05');
	await button(page, 'New trip').click();
	await input(page, 'Name').fill('Harbour');
	await pick(page, 'Boat');
	await expectDrafts(page, { Note: 'Collect later' });
	await input(page, 'Note').fill('');
	await page.evaluate(() => window.workshop.hold());
	await button(page, 'More options').click();
	await expect(button(page, 'More options')).toHaveCount(0);
	await page.evaluate(() => window.workshop.answer());
	await expect(input(page, 'Note')).toHaveValue('');
	await button(page, 'Create trip').click();
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).not.toMatchObject({ note: 'Collect later' });
});

test('the small form of the calendar shows each value that it suggests', async ({ page }) => {
	await open(page, '/trips/calendar?view=day&day=2027-01-05');
	await button(page, 'New trip').click();
	await input(page, 'Name').fill('Harbour');
	await expect(input(page, 'Hours')).toHaveValue('1');
	await expect(input(page, 'Price')).toHaveCount(0);
	await pick(page, 'Bike');
	await expect(input(page, 'Price')).toHaveValue('5');
	await input(page, 'Price').fill('7');
	await expect(input(page, 'Price')).toHaveValue('7');
	await button(page, 'Create trip').click();
	await expect(toast(page)).toContainText('Harbour created');
	expect(await lastSent(page)).toMatchObject({ kindId: 'bike', hours: 1, price: 7 });
});

test('"More options" before anything is typed opens with the same suggestions', async ({
	page
}) => {
	await open(page, '/trips/calendar?view=day&day=2027-01-05');
	await button(page, 'New trip').click();
	await button(page, 'More options').click();
	await expect(button(page, 'More options')).toHaveCount(0);
	await expect(input(page, 'Start')).not.toHaveValue('');
	await expect(input(page, 'Hours')).toHaveValue('1');
});

test('a suggestion stays one after a way back that was called off, and in a narrow window', async ({
	page
}) => {
	await open(page, '/deals');
	await button(page, 'New deal').click();
	await pick(page, 'Bike');
	await expect(input(page, 'Total')).toHaveValue('20');
	await page.goBack();
	await expect(page.getByText('Discard what you typed?')).toBeVisible();
	await button(page, 'Keep editing').click();
	await expect(page.getByText('Discard what you typed?')).toHaveCount(0);
	await pick(page, 'Boat');
	await expectDrafts(page, { Hours: '2', Price: '20', Total: '40' });
	await page.setViewportSize({ width: 390, height: 844 });
	await pick(page, 'Bike');
	await expectDrafts(page, { Hours: '4', Price: '5', Total: '20' });
});

test('what is due follows a deposit that goes out of use', async ({ page }) => {
	await open(page, '/rentals/new');
	await pick(page, 'Boat');
	await expectDrafts(page, { Price: '20', Deposit: '20', Due: '0' });
	await pick(page, 'Van');
	await expect(input(page, 'Deposit')).toHaveCount(0);
	await expectDrafts(page, { Price: '20', Due: '20' });
	await pick(page, 'Boat');
	await expectDrafts(page, { Deposit: '20', Due: '0' });
	await pick(page, 'Now', 'Paid');
	await expect(input(page, 'Deposit')).toHaveCount(0);
	await expectDrafts(page, { Due: '20' });
});

test('a tag goes with the pack that no longer fits', async ({ page }) => {
	await open(page, '/crates/new');
	await pick(page, 'Electric', 'Drive');
	await pick(page, 'Cell', 'Pack');
	await expectDrafts(page, { Tag: 'For cell' });
	await pick(page, 'Fuel', 'Drive');
	await expect(choice(page, 'Pack')).toHaveText('Choose a pack');
	await expectDrafts(page, { Tag: '' });
});

test('a pack that suggests a drive it does not fit leaves a form that saves', async ({ page }) => {
	await open(page, '/crates/new');
	await input(page, 'Name').fill('Harbour');
	await expect(choice(page, 'Drive')).toHaveText('Electric');
	await choice(page, 'Pack').click();
	await page.getByRole('option', { name: 'Big cell', exact: true }).click();
	await input(page, 'Name').fill('Pier');
	await expect(input(page, 'Name')).toHaveValue('Pier');
	await button(page, 'Create crate').click();
	await expect(toast(page)).toContainText('Pier created');
});

const inConflict = async (
	page: Page,
	changes: Parameters<typeof window.workshop.beforeSave>[0],
	typed: Readonly<Record<string, string>>
) => {
	for (const [name, draft] of Object.entries(typed)) await input(page, name).fill(draft);
	await page.evaluate((given) => window.workshop.beforeSave(given), changes);
	await page.evaluate(() => window.workshop.hold());
	await button(page, 'Save').click();
	await expect(page.locator('main')).toContainText('99');
	await page.evaluate(() => window.workshop.answer());
	await expect(page.getByRole('button', { name: /^Use 99/ })).toBeVisible();
};

test('a total follows the price that somebody else saved, after "Use"', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await inConflict(page, { price: 99 }, { Hours: '2', Price: '30' });
	await expectDrafts(page, { Price: '30', Total: '60', Due: '30' });
	await page.getByRole('button', { name: /^Use 99/ }).click();
	await expectDrafts(page, { Price: '99', Hours: '2', Total: '198', Due: '99' });
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('saved');
	expect(await lastSent(page)).toMatchObject({ changes: { hours: 2, total: 198, due: 99 } });
});

test('a total follows the hours that somebody else saved beside a price that stays', async ({
	page
}) => {
	await open(page, '/rentals/tour/edit');
	await page.evaluate(() => window.workshop.changeRental({ hours: 2 }));
	await expectDrafts(page, { Hours: '2', Total: '' });
	await inConflict(page, { price: 99, hours: 5 }, { Price: '30' });
	await page.getByRole('button', { name: /^Keep 30/ }).click();
	await expectDrafts(page, { Price: '30', Hours: '5', Total: '150', Due: '30' });
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('saved');
	expect(await lastSent(page)).toMatchObject({ changes: { price: 30, total: 150, due: 30 } });
});

test('typed and emptied values stay when somebody else saves others', async ({ page }) => {
	await open(page, '/rentals/tour/edit');
	await page.evaluate(() => window.workshop.changeRental({ hours: 2 }));
	await expectDrafts(page, { Hours: '2' });
	await input(page, 'Price').fill('30');
	await expectDrafts(page, { Total: '60', Due: '30' });
	await inConflict(page, { price: 99, hours: 5 }, { Total: '', Due: '7' });
	await page.getByRole('button', { name: /^Keep 30/ }).click();
	await expectDrafts(page, { Price: '30', Hours: '5', Total: '', Due: '7' });
	await button(page, 'Save').click();
	await expect(toast(page)).toContainText('saved');
	expect(await lastSent(page)).toMatchObject({ changes: { price: 30, due: 7 } });
});

test('a function reads a discount that is read-only', async ({ page }) => {
	await open(page, '/rentals/lake/edit');
	await expect(form(page)).toContainText('Discount');
	await input(page, 'Price').fill('50');
	await expectDrafts(page, { Due: '40' });
});

test('a function misses a discount that the form shows empty', async ({ page }) => {
	await open(page, '/rentals/new');
	await input(page, 'Name').fill('Regular');
	await input(page, 'Price').fill('20');
	await expectDrafts(page, { Discount: '5', Due: '15' });
	await form(page).getByRole('checkbox', { name: 'Is limited' }).click();
	await expect(input(page, 'Discount')).not.toBeEditable();
	await expectDrafts(page, { Discount: '', Due: '20' });
});

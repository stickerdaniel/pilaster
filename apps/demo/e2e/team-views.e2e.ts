import * as Effect from 'effect/Effect';
import { expect, type Page } from '@playwright/test';
import { firstFocus, open, standsStill, tabTo, test, type Demo } from './demo.ts';

const CHEAP = '/repairs?cost=..200&saved_view=team.cheap';
const MINE = '/repairs?cost=..500&saved_view=team.cheap';
const [ADA, BEN] = ['1', '4'];
const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const nameOf = (page: Page) => page.locator('[data-slot=view-name]');
const inMenu = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name, exact: true });
const changed = (page: Page) => page.getByRole('dialog', { name: /changed this view/ });
const fits = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const share = ({ clientOf }: Demo, person: string, filters: object) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const client = yield* clientOf(person);
				const { team } = yield* client.PilasterPulse({ desk: null, team: null });
				const held = team?.views.find(({ id }) => id === 'cheap');
				yield* client.PilasterShareViews({
					change: {
						_tag: 'KeepView',
						view: {
							id: 'cheap',
							name: 'Cheap',
							resource: 'Repairs',
							search: '',
							filters: filters as never,
							sort: null
						},
						replaces: held?.version ?? null
					}
				});
			})
		)
	);
const drop = ({ clientOf }: Demo, person: string) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const client = yield* clientOf(person);
				const { team } = yield* client.PilasterPulse({ desk: null, team: null });
				const held = team?.views.find(({ id }) => id === 'cheap');
				yield* client.PilasterShareViews({
					change: {
						_tag: 'DropView',
						view: { id: 'cheap', resource: 'Repairs' },
						replaces: held?.version ?? 0
					}
				});
			})
		)
	);
const saved = ({ clientOf }: Demo) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const client = yield* clientOf(ADA);
				const { team } = yield* client.PilasterPulse({ desk: null, team: null });
				return team?.views.map(({ filters }) => filters);
			})
		)
	);

test('the keyboard alone shares a view, and the menu tells who saved it', async ({ page, few }) => {
	await open(page, few, { path: '/repairs?cost=..200' });
	await tabTo(button(page, 'Save view'));
	await page.keyboard.press('Enter');
	const dialog = page.getByRole('dialog', { name: 'Save view' });
	await expect(dialog.getByLabel('Name')).toBeFocused();
	await page.keyboard.type('Cheap');
	await page.keyboard.press('Tab');
	await expect(dialog.getByRole('checkbox', { name: /^For everybody/ })).toBeFocused();
	await page.keyboard.press('Space');
	await dialog.getByLabel('Name').press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(nameOf(page)).toHaveText('Cheap');
	await expect(button(page, 'View "Cheap"')).toBeFocused();
	await inMenu(page, 'Cheap').hover();
	await expect(page.locator('[data-slot=tooltip-content]')).toHaveText(/^Shared, saved by .+ on /);
});

test('the keyboard alone settles a view that two people changed, and Escape changes nothing', async ({
	page,
	few
}) => {
	await share(few, ADA, { cost: [{ to: 200 }] });
	const { settled } = await open(page, few, { path: MINE });
	await expect(nameOf(page)).toHaveText('Cheap, changed');
	await expect(button(page, 'Save')).toBeVisible();
	await settled();
	await expect(button(page, 'Save')).not.toBeFocused();
	await page.goto(`${few.url}${CHEAP}`);
	await expect(nameOf(page)).toHaveText('Cheap');
	await page.getByRole('searchbox').fill('a');
	await expect(nameOf(page)).toHaveText('Cheap, changed');
	await page.goto(`${few.url}${MINE}`);
	await expect(nameOf(page)).toHaveText('Cheap, changed');
	await share(few, BEN, { cost: [{ to: 300 }], internal: [false] });
	await tabTo(button(page, 'Save'));
	await page.keyboard.press('Enter');
	const box = (name: string) => changed(page).getByRole('checkbox', { name });
	await expect(box('Cost in coins')).toBeFocused();
	await expect(box('Cost in coins')).toBeChecked();
	await expect(box('Internal')).not.toBeChecked();
	await page.keyboard.press('Enter');
	await expect(changed(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(changed(page)).toHaveCount(0);
	expect(await saved(few)).toEqual([{ cost: [{ to: 300 }], internal: [false] }]);
	await expect(page).toHaveURL(/cost=\.\.500/);

	await tabTo(button(page, 'Save'));
	await page.keyboard.press('Enter');
	await expect(box('Cost in coins')).toBeFocused();
	await page.keyboard.press('Space');
	await expect(button(page, 'Replace 0 values')).toHaveAttribute('aria-disabled', 'true');
	await page.keyboard.press('Space');
	await tabTo(button(page, 'Replace 1 value'));
	await page.keyboard.press('Enter');
	await expect(changed(page)).toHaveCount(0);
	await expect(nameOf(page)).toHaveText('Cheap');
	await expect(page).toHaveURL(/internal=false/);
	expect(await saved(few)).toEqual([{ cost: [{ to: 500 }], internal: [false] }]);
	await expect(button(page, 'View "Cheap"')).toBeFocused();
});

test('"Save as new" in the question opens the form, for a changed view and for a removed one', async ({
	page,
	few
}) => {
	await share(few, ADA, { cost: [{ to: 200 }] });
	await open(page, few, { path: CHEAP });
	await expect(nameOf(page)).toHaveText('Cheap');
	await page.goto(`${few.url}${MINE}`);
	await expect(nameOf(page)).toHaveText('Cheap, changed');
	await share(few, BEN, { cost: [{ to: 300 }] });
	await button(page, 'Save').click();
	await changed(page).getByRole('button', { name: 'Save as new' }).click();
	const dialog = page.getByRole('dialog', { name: 'Save view' });
	await expect(dialog.getByLabel('Name')).toBeFocused();
	await expect(changed(page)).toHaveCount(0);
	await page.keyboard.type('Mine');
	await page.keyboard.press('Enter');
	await expect(nameOf(page)).toHaveText('Mine');
	expect(await saved(few)).toEqual([{ cost: [{ to: 300 }] }]);

	await page.goto(`${few.url}/repairs?cost=..300&saved_view=team.cheap`);
	await expect(nameOf(page)).toHaveText('Cheap');
	await drop(few, BEN);
	await page.goto(`${few.url}${MINE}`);
	await expect(nameOf(page)).toHaveText('Cheap, removed');
	await button(page, 'Save as new').click();
	await expect(dialog.getByLabel('Name')).toHaveValue('Cheap');
	await dialog.getByRole('checkbox', { name: /^For everybody/ }).click();
	await dialog.getByRole('button', { name: 'Save view' }).click();
	await expect(nameOf(page)).toHaveText('Cheap');
	expect(await saved(few)).toEqual([{ cost: [{ to: 500 }] }]);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a finger shares a view, settles a change of two people and takes the view back', async ({
		page,
		few
	}) => {
		await open(page, few, { path: '/repairs?cost=..200' });
		await button(page, 'Save view').tap();
		const sheet = page.getByRole('dialog', { name: 'Save view' });
		await firstFocus(page);
		await sheet.getByLabel('Name').fill('Cheap');
		await sheet.getByRole('checkbox', { name: /^For everybody/ }).tap();
		await sheet.getByRole('button', { name: 'Save view' }).tap();
		await expect(nameOf(page)).toHaveText('Cheap');
		await page.getByRole('searchbox').fill('a');
		await expect(nameOf(page)).toHaveText('Cheap, changed');
		await button(page, 'Save').tap();
		await expect(nameOf(page)).toHaveText('Cheap');
		await button(page, 'View "Cheap"').tap();
		await standsStill(page);
		expect(await fits(page)).toBe(true);
		await page
			.getByRole('dialog')
			.getByRole('button', { name: /^Only for me/ })
			.tap();
		await expect(page.getByText('Cheap is now only for you')).toBeVisible();
		expect(await saved(few)).toEqual([]);
	});
});

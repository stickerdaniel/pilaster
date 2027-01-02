import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { firstFocus, holdBack, open, quotedSet, set, tabTo, test, write } from './demo.ts';

const few = { ...quotedSet, bookings: set.bookings.slice(0, 8) };
const [target] = set.repairs as [(typeof set.repairs)[number]];
const FORM = `/repairs/${target.id}/edit`;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('dialog', { name: `Edit ${target.title}` });
const cost = (page: Page) => page.getByRole('spinbutton', { name: 'Cost in coins' });
const topOf = (page: Page, label: string) =>
	page.getByLabel(label).evaluate((node) => Math.round(node.getBoundingClientRect().top));

for (const width of [1440, 390])
	test(`one click takes the value of the other person at ${width} px, and the focus stands in its input`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const demo = await start(few);
		await open(page, demo, { path: FORM });
		await write(cost(page), '400');
		const changes = { cost: 300 };
		await Effect.runPromise(demo.client.UpdateRepair({ id: target.id, revision: 1, changes }));
		await button(page, 'Save').click();
		await expect(page.getByRole('alert')).toHaveText(/ changed it to 300 while you typed\.$/);
		await expect(cost(page)).toHaveValue('400');
		await expect(cost(page)).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(button(page, 'Use 300 for cost in coins')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(cost(page)).toHaveValue('300');
		await expect(cost(page)).toBeFocused();
		await expect(page.getByRole('alert')).toHaveCount(0);
		await button(page, 'Save').click();
		await expect(form(page)).toHaveCount(0);
	});

test('a person sees that the fields are closed while a save is under way', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: FORM });
	await write(cost(page), '400');
	const { release } = await holdBack(page, 'UpdateRepair');
	const fields = [
		page.getByRole('textbox', { name: 'Title' }),
		page.getByRole('combobox', { name: 'Room' }),
		page.getByRole('toolbar', { name: 'Tags' }),
		page.getByRole('checkbox', { name: 'Internal' })
	];
	for (const field of fields) await expect(field).toHaveCSS('opacity', '1');
	await button(page, 'Save').click();
	for (const field of fields) await expect(field).toHaveCSS('opacity', '0.5');
	release();
	await expect(button(page, 'Save')).toHaveCount(0);
});

test('one click keeps the own value, and the form stays open until Save', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: FORM });
	await write(cost(page), '400');
	const changes = { cost: 300 };
	await Effect.runPromise(demo.client.UpdateRepair({ id: target.id, revision: 1, changes }));
	await button(page, 'Save').click();
	await expect(cost(page)).toBeFocused();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await expect(button(page, 'Keep 400 for cost in coins')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toHaveCount(0);
	await expect(cost(page)).toBeFocused();
	await expect(cost(page)).toHaveValue('400');
	await expect(page.getByText('1 unsaved change')).toBeVisible();
	await button(page, 'Save').click();
	await expect(form(page)).toHaveCount(0);
});

test('a person types over their own value at once when somebody else changed it too', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: FORM });
	await write(cost(page), '400');
	const changes = { cost: 300 };
	await Effect.runPromise(demo.client.UpdateRepair({ id: target.id, revision: 1, changes }));
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveCount(1);
	await expect(cost(page)).toBeFocused();
	await page.keyboard.type('350');
	await expect(cost(page)).toHaveValue('350');
	await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a form that stays open after a save names the change that no read showed yet', async ({
	page,
	start
}) => {
	const demo = await start(few);
	const { id } = target;
	await open(page, demo, { path: FORM });
	await expect(cost(page)).toHaveValue('20');
	const reads = await holdBack(page, 'RepairDetails');
	const changes = { cost: 300 };
	await Effect.runPromise(demo.client.UpdateRepair({ id, revision: 1, changes }));
	await page.getByLabel('Title').fill('Hinge is loose');
	await button(page, 'Save and keep editing').click();
	await expect(page.getByRole('heading', { name: 'Edit Hinge is loose' })).toBeVisible();
	await expect.poll(() => reads.held.length).toBeGreaterThan(0);
	await expect(cost(page)).toHaveValue('20');
	await write(cost(page), '140');
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText(/ changed it to 300 while you typed\.$/);
	const found = await Effect.runPromise(demo.client.RepairDetails({ id }));
	expect(found?.record).toMatchObject({ cost: 300, title: 'Hinge is loose' });
});

for (const width of [1440, 390])
	test(`Edit stands before Archive on the page and in the row menu at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const demo = await start(few);
		await open(page, demo, { path: '/repairs' });
		await button(page, `Actions for ${target.title}`).first().click();
		await expect(page.getByRole('menuitem')).toHaveText([
			'Plan repair',
			'Edit',
			'Archive',
			`Only ${set.rooms.find(({ id }) => id === target.roomId)?.name}`,
			'Only Hinge',
			'Only Wood screws'
		]);
		await page.keyboard.press('Escape');
		await open(page, demo, { path: `/parts/${target.partIds[0]}` });
		await expect(button(page, 'Edit')).toBeVisible();
		const [edit, archive] = await Promise.all(
			['Edit', 'Archive'].map((name) => button(page, name).boundingBox())
		);
		const placeOf = (box: typeof edit) => (box?.y ?? 0) * width + (box?.x ?? 0);
		expect(placeOf(edit)).toBeLessThan(placeOf(archive));
	});

test('the fields below an edited one move at most once, and a closing form keeps its text', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: FORM });
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	const below = async () => [await topOf(page, 'Due on'), await topOf(page, 'Description')];
	const places = new Set([JSON.stringify(await below())]);
	for (const text of ['1', '12', '', '34']) {
		await write(cost(page), text);
		places.add(JSON.stringify(await below()));
	}
	expect(places.size).toBeLessThanOrEqual(2);

	const shown = await page.evaluateHandle((name) => {
		const seen: string[] = [];
		const watch = () => {
			const dialog = [...document.querySelectorAll('[role=dialog]')].find((node) =>
				node.textContent?.includes(name)
			);
			const input = dialog?.querySelector<HTMLInputElement>('input[type=number]');
			if (input) seen.push(input.value);
			requestAnimationFrame(watch);
		};
		watch();
		return seen;
	}, `Edit ${target.title}`);
	await button(page, 'Save').click();
	await expect(form(page)).toHaveCount(0);
	expect(new Set(await shown.jsonValue())).toEqual(new Set(['34']));
});

for (const press of ['click', 'tap'] as const)
	test.describe(() => {
		test.use({ hasTouch: press === 'tap' });
		test(`a tag that is typed without Enter is saved with a ${press} on Save, and Escape drops it`, async ({
			page,
			start
		}) => {
			await open(page, await start(few), { path: FORM });
			await firstFocus(page);
			const tags = page.getByRole('combobox', { name: 'Tags' });
			const chips = page.getByRole('toolbar', { name: 'Tags' }).getByRole('button');
			const known = target.tags.length;
			await tags.click();
			await page.keyboard.type('Sun side');
			await page.keyboard.press('Escape');
			await expect(tags).toHaveValue('');
			await expect(page.getByText('No unsaved changes')).toBeVisible();
			await page.keyboard.type('Draughty');
			await expect(page.getByText('1 unsaved change')).toBeVisible();
			await expect(chips).toHaveCount(known);
			await page.keyboard.press('Tab');
			await expect(tags).toHaveValue('');
			await expect(chips).toHaveCount(known + 1);
			await tags.click();
			await page.keyboard.type('North side');
			await button(page, 'Save')[press]();
			await expect(form(page)).toHaveCount(0);
			const names = page.getByRole('definition').getByRole('listitem');
			for (const tag of ['Draughty', 'North side'])
				await expect(names.getByText(tag, { exact: true })).toBeVisible();
		});
	});

test('the keyboard alone fills a list, and Escape closes the list before the dialog', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: FORM, shape: 'dialog' });
	await firstFocus(page);
	const tags = page.getByRole('combobox', { name: 'Tags' });
	const chips = page.getByRole('toolbar', { name: 'Tags' }).getByRole('button');
	const known = target.tags.length;
	await tabTo(tags);
	await expect(chips).toHaveCount(known);
	await page.keyboard.type(target.tags[0]?.toLowerCase() ?? '');
	await expect(page.getByRole('option')).toHaveText([/Already added$/]);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('option')).toHaveCount(1);
	await expect(chips).toHaveCount(known);
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.type('Draught');
	await page.keyboard.press('Enter');
	await expect(chips).toHaveCount(known + 1);
	await page.keyboard.press('Backspace');
	await expect(chips).toHaveCount(known);

	await page.keyboard.press('ArrowDown');
	await expect(page.getByRole('listbox', { name: 'Tags' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('listbox', { name: 'Tags' })).toBeHidden();
	await expect(form(page)).toBeVisible();
	await expect(chips).toHaveCount(known);
	await page.keyboard.press('Escape');
	await expect(form(page)).toHaveCount(0);
});

for (const width of [1440, 390])
	test(`a span and a text from the address survive a reload, and the keyboard removes them at ${width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize({ width, height: 844 });
		const text = 'the technician needs the room for two hours';
		const path = `/repairs?cost=20..100&description=${text.replaceAll(' ', '+')}`;
		await open(page, full, { path });
		const [cost, description] = ['Cost in coins: 20 to 100', `Description: contains "${text}"`].map(
			(name) => page.getByRole('button', { name: `Remove the filter ${name}` })
		) as [Locator, Locator];
		const filter = page.getByRole('button', { name: 'Filter', exact: true });
		await expect(description).toBeVisible();
		await page.reload();
		await expect(cost).toBeVisible();
		const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
		expect(wide).toBe(0);
		await cost.press('Enter');
		await expect(page).toHaveURL(new RegExp(`/repairs\\?description=[^&]+$`));
		await expect(filter).toBeFocused();
		await description.press('Enter');
		await expect(page).toHaveURL(/\/repairs$/);
		await expect(filter).toBeFocused();
	});

import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { firstFocus, open, openBoard, set, test } from './demo.ts';

const few = { ...set, bookings: [] };
const [studio] = set.rooms;
if (!studio) throw new Error('no room');
const EDIT = `/rooms/${studio.id}/edit`;
const SIZES = [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const text = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const boxOf = async (locator: Locator) => {
	const box = await locator.boundingBox();
	if (!box) throw new Error('not on the page');
	return box;
};
const tabTo = async (target: Locator) => {
	const page = target.page();
	for (let presses = 0; presses < 40; presses += 1) {
		if (await target.evaluate((element) => element === document.activeElement)) return;
		await page.keyboard.press('Tab');
	}
	await expect(target).toBeFocused();
};
const placesIn = (page: Page, those = 'input, textarea, button, label, [role=textbox]') =>
	page.getByRole('dialog').evaluate(
		(dialog, those) =>
			[...dialog.querySelectorAll<HTMLElement>(those)].map((element) => {
				let [x, y] = [0, 0];
				for (
					let at: Element | null = element;
					at instanceof HTMLElement && at !== dialog;
					at = at.offsetParent
				) {
					x += at.offsetLeft;
					y += at.offsetTop;
				}
				const { offsetWidth, offsetHeight } = element;
				return { x, y, width: offsetWidth, height: offsetHeight };
			}),
		those
	);

for (const viewport of SIZES)
	test.describe(`at ${viewport.width} px`, () => {
		test.use({ viewport });

		test('a person writes both languages with the keyboard, leaves one text out and saves', async ({
			page,
			start
		}) => {
			const demo = await start(few);
			await open(page, demo, { path: EDIT });
			await firstFocus(page);
			await expect(page.getByRole('toolbar')).toHaveCount(4);
			await tabTo(text(page, 'Title (English)'));
			await page.keyboard.press('ControlOrMeta+A');
			await page.keyboard.type('Studio');
			await page.keyboard.press('Tab');
			await expect(text(page, 'Title (German, optional)')).toBeFocused();
			await page.keyboard.press('Delete');
			await tabTo(text(page, 'Description (English, optional)'));
			await page.keyboard.press('ControlOrMeta+A');
			await page.keyboard.type('Bring a lamp.');
			await tabTo(text(page, 'Description (German, optional)'));
			await page.keyboard.press('ControlOrMeta+A');
			await page.keyboard.type('Bringt eine Lampe mit.');
			await expect(page.getByText('Title is missing in German.')).toBeVisible();
			await tabTo(button(page, 'Save'));
			await page.keyboard.press('Enter');
			await expect(page.getByText('Studio saved')).toBeVisible();
			const stored = await Effect.runPromise(demo.client.RoomDetails({ id: studio.id }));
			expect(stored?.record).toMatchObject({
				title: { en: 'Studio', de: '' },
				description: { en: 'Bring a lamp.', de: 'Bringt eine Lampe mit.' }
			});
			await expect(
				page.getByRole('definition').filter({ hasText: /^English\s*Studio/ })
			).toContainText('Missing');
		});

		test('a refusal in either language has the focus at its input', async ({ page, start }) => {
			await open(page, await start(few), { path: EDIT });
			await firstFocus(page);
			const german = text(page, 'Description (German, optional)');
			await expect(page.getByRole('toolbar')).toHaveCount(4);
			await german.fill('x'.repeat(2001));
			await button(page, 'Save').click();
			await expect(german).toBeFocused();
			await expect(page.getByRole('alert')).toHaveText('Shorten this to 2000 characters.');
			await german.fill('Kurz.');
			await text(page, 'Title (English)').fill('');
			await text(page, 'Name').focus();
			await button(page, 'Save').click();
			await expect(text(page, 'Title (English)')).toBeFocused();
			await expect(page.getByRole('alert')).toHaveText('Enter a title in English.');
			await text(page, 'Name').focus();
			await button(page, 'Title in English').click();
			await expect(text(page, 'Title (English)')).toBeFocused();
			await expect(text(page, 'Title (English)')).toBeInViewport();
		});

		test('of three languages a refusal in another one is a link that goes there', async ({
			page
		}) => {
			await openBoard(page, '/exhibits/lantern/edit');
			await firstFocus(page);
			await page.getByRole('radio', { name: 'German' }).click();
			await text(page, 'Title (German)').fill('');
			await page.getByRole('radio', { name: 'French' }).click();
			await expect(text(page, 'Title (German)')).toBeHidden();
			await button(page, 'Save').click();
			await expect(page.getByRole('radio', { name: 'German 1 missing 1 problem' })).toBeVisible();
			await button(page, 'Title in German').focus();
			await page.keyboard.press('Enter');
			await expect(text(page, 'Title (German)')).toBeFocused();
			await expect(page.getByRole('radio', { name: 'German' })).toBeChecked();
			await expect(page.getByRole('alert')).toHaveText('Enter a title in German.');
		});

		test('nothing moves when a badge or a count appears', async ({ page, start }) => {
			await open(page, await start(few), { path: '/rooms/new' });
			await expect(page.getByRole('toolbar')).toHaveCount(4);
			const before = await placesIn(page);
			await text(page, 'Title (English, optional)').fill('Studio');
			await text(page, 'Description (German, optional)').fill('Ein Raum.');
			await expect(page.locator('[data-slot=missing]')).toHaveCount(2);
			expect(await placesIn(page)).toEqual(before);
		});

		test('nothing moves in three languages when a badge or a count appears', async ({ page }) => {
			await openBoard(page, '/exhibits/new');
			await expect(page.getByRole('toolbar')).toHaveCount(1);
			const before = await placesIn(page);
			await text(page, 'Title (English, optional)').fill('Lantern');
			await page.getByRole('radio', { name: 'French' }).click();
			for (const name of ['Teaser', 'Guide'])
				await text(page, `${name} (French, optional)`).fill('Lanterne');
			await expect(page.getByRole('radio', { name: 'German 3 missing' })).toBeVisible();
			await page.getByRole('radio', { name: 'English 2 missing' }).click();
			expect(await placesIn(page)).toEqual(before);
		});

		test('one link opens a long text in both languages', async ({ page, start }) => {
			await page.setViewportSize({ ...viewport, height: 3000 });
			await open(page, await start(few), { path: `/rooms/${studio.id}` });
			const [english, german] = [
				page.getByText('Put the lamps back'),
				page.getByText('Räumt die Lampen')
			];
			await expect(button(page, 'Show all')).toHaveCount(1);
			await expect(english).not.toBeInViewport();
			await expect(german).not.toBeInViewport();
			await button(page, 'Show all').click();
			await expect(english).toBeInViewport();
			await expect(german).toBeInViewport();
			const [first, second] = [await boxOf(english), await boxOf(german)];
			if (viewport.width === 390) expect(second.y).toBeGreaterThan(first.y);
			else expect(second.x).toBeGreaterThan(first.x);
		});
	});

test('from 1280 px on two languages stand in one row, and below that under each other', async ({
	page,
	start
}) => {
	const titles = async (width: number) => {
		await page.setViewportSize({ width, height: 900 });
		const [english, german] = await placesIn(page, 'input[lang]');
		if (!english || !german) throw new Error('no title in two languages');
		return { english, german };
	};
	await open(page, await start(few), { path: EDIT });
	await firstFocus(page);
	const wide = await titles(1280);
	expect(wide.german).toEqual({ ...wide.english, x: wide.german.x });
	expect(wide.german.x).toBeGreaterThan(wide.english.x + wide.english.width);
	const narrow = await titles(1279);
	expect(narrow.german).toEqual({ ...narrow.english, y: narrow.german.y });
	expect(narrow.german.y).toBeGreaterThan(narrow.english.y + narrow.english.height);
});

test('Undo takes back a change in its own language and keeps the one in the other', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: EDIT });
	await firstFocus(page);
	await expect(page.getByRole('toolbar')).toHaveCount(4);
	const english = text(page, 'Description (English, optional)');
	const german = text(page, 'Description (German, optional)');
	const before = await english.innerText();
	for (const [field, words] of [
		[english, ' Knock first.'],
		[german, ' Klopft an.']
	] as const) {
		await field.click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.type(words);
	}
	await expect(page.getByText('2 unsaved changes')).toBeVisible();
	await english.focus();
	await page.keyboard.press('ControlOrMeta+Z');
	await expect(page.getByText('1 unsaved change')).toBeVisible();
	expect(await english.innerText()).toBe(before);
	await expect(german).toContainText('Klopft an.');
});

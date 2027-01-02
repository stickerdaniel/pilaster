import { expect, type Locator, type Page } from '@playwright/test';
import { open, set, tabTo, test, three, type Start } from './demo.ts';

const [first, ...others] = set.repairs;
if (!first) throw new Error('The records have no repair');
const TITLE = 'The door of the small workshop on the second floor sticks in its frame';
const DESCRIPTION =
	'The lower hinge came loose after the delivery on Monday. Two screws are missing and the frame has a crack beside the lock. Please bring longer screws and wood glue, and check the other door as well.';
const SIZE = 'GALVANIZED STEEL WITH COUNTERSUNK HEADS';
const ONE_LINE = 24;

const edit = async (page: Page, start: Start, title: string) => {
	const repairs = [{ ...first, title, description: DESCRIPTION }, ...others];
	const { settled } = await open(page, await start({ ...three, repairs }), {
		path: `/repairs/${first.id}/edit`
	});
	await settled();
};
const field = (page: Page, name: string) =>
	page.getByRole('textbox', { name: new RegExp(`^${name}`) });
const former = (page: Page, text: string) =>
	page.getByRole('paragraph').getByText(`Was ${text}`, { exact: true });
const tip = (page: Page) => page.locator('[data-slot=tooltip-content]');
const type = async (page: Page, name: string, text: string) => {
	await field(page, name).click();
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.insertText(text);
};
const heightOf = (note: Locator) => note.evaluate((node) => node.getBoundingClientRect().height);

const tellsBeside = async (page: Page, text: string) => {
	await expect(tip(page)).toHaveText(`Was ${text}`);
	const note = await former(page, text).boundingBox();
	const shown = await tip(page).boundingBox();
	if (!note || !shown) throw new Error('The note or its tip is not on the page');
	const gap = Math.max(shown.y - note.y - note.height, note.y - shown.y - shown.height);
	expect(gap).toBeLessThan(ONE_LINE);
};

test('a short former value is whole on the page and takes no stop of the Tab key', async ({
	page,
	start
}) => {
	await edit(page, start, 'Door sticks');
	await type(page, 'Title', 'Door is mended');
	await expect(former(page, 'Door sticks')).toBeVisible();
	await expect(former(page, 'Door sticks')).not.toHaveAttribute('tabindex');
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a long former value in a list takes one line and tells its whole text', async ({
		page,
		start
	}) => {
		const [part, ...rest] = set.parts;
		if (!part) throw new Error('The records have no part');
		const sizes = [{ id: 'steel', name: SIZE, price: null, pack: 10 }];
		const parts = [{ ...part, sizes }, ...rest];
		const { settled } = await open(page, await start({ ...three, parts }), {
			path: `/parts/${part.id}/edit`
		});
		await settled();
		const name = page.getByRole('group', { name: /^Sizes/ }).getByRole('textbox', { name: 'Name' });
		await page.getByRole('button', { name: new RegExp(SIZE) }).click();
		await name.fill('Brass');
		expect(await heightOf(former(page, SIZE))).toBeLessThan(ONE_LINE);
		await former(page, SIZE).tap();
		await tellsBeside(page, SIZE);
	});

	test('a long former value takes one line and tells its whole text by Tab and by tap', async ({
		page,
		start
	}) => {
		await edit(page, start, TITLE);
		await type(page, 'Title', 'Door is mended');
		await type(page, 'Description', 'Both hinges are new.');
		for (const text of [TITLE, DESCRIPTION]) {
			expect(await heightOf(former(page, text))).toBeLessThan(ONE_LINE);
			await tabTo(former(page, text));
			await tellsBeside(page, text);
			await page.keyboard.press('Escape');
			await expect(tip(page)).toBeHidden();
			await field(page, 'Title').focus();
		}
		for (const text of [DESCRIPTION, TITLE]) {
			await former(page, text).tap();
			await tellsBeside(page, text);
		}
	});
});

for (const width of [1440, 390])
	test(`at ${width} px an error leaves at most one empty line below it`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await edit(page, start, TITLE);
		await type(page, 'Description', 'a'.repeat(1001));
		const gapTo = async (note: Locator) => {
			const box = await field(page, 'Description').boundingBox();
			const below = await note.boundingBox();
			if (!box || !below) throw new Error('The field or its note is not on the page');
			return below.y - box.y - box.height;
		};
		await expect(former(page, DESCRIPTION)).toHaveAttribute('tabindex', '0');
		const gapAbove = await gapTo(former(page, DESCRIPTION));
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		const error = page.getByText('Shorten this to 1,000 characters.');
		await expect(error).toBeVisible();
		expect(await gapTo(error)).toBeCloseTo(gapAbove, 1);
		const empty = await error.evaluate((node) => {
			const text = document.createRange();
			text.selectNodeContents(node);
			const field = node.closest('[data-slot=field]');
			return (field?.getBoundingClientRect().bottom ?? 0) - text.getBoundingClientRect().bottom;
		});
		expect(empty).toBeLessThan(ONE_LINE);
		await expect(former(page, DESCRIPTION)).toHaveCount(0);
	});

import { expect, type Locator, type Page } from '@playwright/test';
import { drawn, firstFocus, holdTasks, open, quotedSet, set, standsStill, test } from './demo.ts';

const LINES = Array.from({ length: 60 }, (_, at) => `Line ${at + 1}`);
const TEXT = LINES.join('\n\n');
const [room] = set.rooms;
const [repair] = set.repairs;
if (!room || !repair) throw new Error('a set without the records of these tests');
const long = {
	...quotedSet,
	bookings: [],
	rooms: [{ ...room, description: { en: TEXT, de: '' } }, ...set.rooms.slice(1)],
	repairs: [{ ...repair, description: TEXT }, ...set.repairs.slice(1)]
};

const REPAIR = { path: `/repairs/${repair.id}/edit`, name: 'Description (optional)' };
const FORMS: ReadonlyArray<
	Pick<NonNullable<Parameters<typeof open>[2]>, 'shape'> &
		Readonly<Record<'form' | 'path' | 'name', string>>
> = [
	{ form: 'page', ...REPAIR },
	{
		form: 'page with links to its sections',
		path: `/rooms/${room.id}/edit`,
		name: 'Description (English, optional)'
	},
	{ form: 'panel', ...REPAIR, shape: 'panel' },
	{ form: 'dialog', ...REPAIR, shape: 'dialog' }
];

const isReached = (locator: Locator) =>
	locator.evaluate((node) => {
		const { x, y, width, height } = node.getBoundingClientRect();
		return [y + 1, y + height - 1].every((at) =>
			node.contains(document.elementFromPoint(x + width / 2, at))
		);
	});

const isCaretReached = (text: Locator) =>
	text.evaluate(async (node) => {
		await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
		const lineOf = () => {
			if (!(node instanceof HTMLTextAreaElement))
				return document.getSelection()?.focusNode?.parentElement?.getBoundingClientRect();
			const { lineHeight, paddingTop } = getComputedStyle(node);
			const above = node.value.slice(0, node.selectionStart).split('\n').length - 1;
			const height = parseFloat(lineHeight);
			const top = node.getBoundingClientRect().top + parseFloat(paddingTop) + above * height;
			return new DOMRect(0, top, 0, height);
		};
		const line = lineOf();
		if (!line) return false;
		const x = node.getBoundingClientRect().x + 20;
		return [line.top + 3, line.bottom - 3].every((at) =>
			node.contains(document.elementFromPoint(x, at))
		);
	});

test.use({ contextOptions: { reducedMotion: 'reduce' } });

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
])
	for (const { form, path, name, shape } of FORMS)
		test.describe(`in a ${form} at ${viewport.width} px`, () => {
			test.use({ viewport });

			const opened = async (page: Page, demo: Parameters<typeof open>[1]) => {
				await open(page, demo, { path, shape });
				const text = page.getByRole('textbox', { name, exact: true });
				const field = page.locator('[data-slot=field]').filter({ has: text });
				await expect(field.getByRole('toolbar')).toBeVisible();
				await firstFocus(page);
				await standsStill(page);
				const tool = (name: string) => field.getByRole('button', { name, exact: true });
				return { text, tool, save: page.getByRole('button', { name: 'Save', exact: true }) };
			};

			test('the toolbar stays in view while a part of the text is, and covers nothing else', async ({
				page,
				start
			}) => {
				const { text, tool, save } = await opened(page, await start(long));
				const places = page.getByRole('navigation', { name: 'Groups' });
				const linked = await places.count();
				for (const line of ['Line 20', 'Line 40', 'Line 58']) {
					const paragraph = text.getByText(line, { exact: true });
					await paragraph.evaluate((node) => node.scrollIntoView({ block: 'center' }));
					for (const seen of [paragraph, tool('Bold'), tool('Show Markdown'), save])
						await expect.poll(() => isReached(seen)).toBe(true);
					if (linked > 0) expect(await isReached(places)).toBe(true);
				}
				await text.getByText('Line 58', { exact: true }).click();
				await page.keyboard.press('Shift+ArrowLeft');
				await page.keyboard.press('Shift+ArrowLeft');
				await tool('Bold').click();
				await expect(text.locator('strong')).toHaveText('58');
			});

			test('the text stays where it is while the keyboard goes to the toolbar and back', async ({
				page,
				start
			}) => {
				const { text } = await opened(page, await start(long));
				const line = text.getByText('Line 30', { exact: true });
				await line.evaluate((node) => node.scrollIntoView({ block: 'center' }));
				await line.dblclick();
				const top = () => line.evaluate((node) => Math.round(node.getBoundingClientRect().top));
				const before = await top();
				for (const key of ['Shift+Tab', 'ArrowRight', 'ArrowRight', 'Tab']) {
					await page.keyboard.press(key);
					await page.evaluate(() => new Promise(requestAnimationFrame));
					expect(await top(), key).toBe(before);
				}
				await expect(text).toBeFocused();
			});

			test('the line with the caret stays between the toolbar and the save bar', async ({
				page,
				start
			}) => {
				await page.setViewportSize({ width: viewport.width, height: 560 });
				const { text, tool } = await opened(page, await start(long));
				const walk = async (key: string, times: number) => {
					const hidden: number[] = [];
					for (let at = 0; at < times; at++) {
						await page.keyboard.press(key);
						if (!(await isCaretReached(text))) hidden.push(at);
					}
					expect(hidden).toEqual([]);
				};
				const middle = text.getByText('Line 30', { exact: true });
				await middle.evaluate((node) => node.scrollIntoView({ block: 'center' }));
				await middle.click();
				await walk('ArrowUp', 8);
				await walk('ArrowDown', 16);
				await tool('Show Markdown').click();
				await expect(text).toBeFocused();
				await text.evaluate((node: HTMLTextAreaElement) => {
					const at = node.value.indexOf('Line 30');
					node.setSelectionRange(at, at);
				});
				await walk('ArrowDown', 14);
				await walk('ArrowUp', 24);
			});
		});

test('keys faster than the page go through the toolbar and back to the text', async ({
	page,
	start
}) => {
	const tasks = await holdTasks(page);
	await open(page, await start(long), { path: REPAIR.path });
	const text = page.getByRole('textbox', { name: REPAIR.name, exact: true });
	const tool = (name: string) => page.getByRole('button', { name, exact: true });
	await expect(tool('Bold')).toBeVisible();
	await text.click();
	await page.keyboard.press('Shift+Tab');
	await expect(page.getByRole('combobox', { name: 'Paragraph style' })).toBeFocused();
	await tasks.fromNow();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await expect(tool('Italic')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(text).toBeFocused();
	await tasks.release();
	await drawn(page);
	await expect(text).toBeFocused();
});

test('keys faster than the page leave the toolbar after "Bold", and the focus stays there', async ({
	page,
	start
}) => {
	const tasks = await holdTasks(page);
	await open(page, await start(long), { path: REPAIR.path });
	const text = page.getByRole('textbox', { name: REPAIR.name, exact: true });
	const bold = page.getByRole('button', { name: 'Bold', exact: true });
	const room = page.getByRole('combobox', { name: 'Room', exact: true });
	await expect(bold).toBeVisible();
	await firstFocus(page);
	await text.click();
	await tasks.fromNow();
	await page.keyboard.type('Bring ');
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('ArrowRight');
	await expect(bold).toBeFocused();
	await page.keyboard.press('Space');
	await expect(bold).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Shift+Tab');
	await expect(room).toBeFocused();
	await tasks.release();
	await drawn(page);
	await expect(room).toBeFocused();
});

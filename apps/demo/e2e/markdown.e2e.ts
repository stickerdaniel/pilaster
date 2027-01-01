import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { firstFocus, manifest, open, quotedSet, set, test, visit } from './demo.ts';

const few = { ...quotedSet, bookings: set.bookings.slice(0, 8) };
const [target] = set.repairs as [(typeof set.repairs)[number]];
const withText = (description: string) => ({
	...few,
	repairs: [{ ...target, description }, ...set.repairs.slice(1)]
});
const PAGE = `/repairs/${target.id}`;
const FORM = `${PAGE}/edit`;
const DIALOG = `Edit ${target.title}`;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const editor = (page: Page) => page.getByRole('textbox', { name: 'Description' });
const cost = (page: Page) => page.getByRole('spinbutton', { name: 'Cost in coins' });
const toggle = (page: Page) => button(page, 'Show Markdown');
const keys = (page: Page) => page.getByText('leaves the text');

test.use({ contextOptions: { reducedMotion: 'reduce' } });

const ready = async (page: Page) => {
	await expect(page.getByRole('toolbar', { name: 'Format' })).toBeVisible();
	await firstFocus(page);
};

const paste = async (page: Page, html: string, text = 'plain') => {
	await page.evaluate(
		([html, text]) => {
			const copy = (event: ClipboardEvent) => {
				event.clipboardData?.setData('text/html', html);
				event.clipboardData?.setData('text/plain', text);
				event.preventDefault();
				event.stopImmediatePropagation();
			};
			window.addEventListener('copy', copy, { capture: true, once: true });
		},
		[html, text] as const
	);
	await page.keyboard.press('ControlOrMeta+C');
	await page.keyboard.press('ControlOrMeta+V');
};

const styled = async (page: Page, name: string) => {
	await page.getByRole('combobox', { name: 'Paragraph style' }).click();
	await page.getByRole('option', { name, exact: true }).click();
	await expect(editor(page)).toBeFocused();
};

const WRITTEN = `## Before you come

Bring **two** ladders and *one* [key](https://example.com/key).

- One long
- One short

1. Ring
2. Wait

Ask the office and the desk.`;

for (const width of [1440, 390])
	test(`a person who knows no Markdown writes, saves and finds a formatted text at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const demo = await start(withText(''));
		await open(page, demo, { path: FORM });
		await ready(page);
		await editor(page).click();
		await styled(page, 'Heading');
		await page.keyboard.type('Before you come');
		await page.keyboard.press('Enter');
		await page.keyboard.type('Bring ');
		await page.keyboard.press('ControlOrMeta+B');
		await page.keyboard.type('two');
		await page.keyboard.press('ControlOrMeta+B');
		await page.keyboard.type(' ladders and ');
		await button(page, 'Italic').click();
		await page.keyboard.type('one');
		await page.keyboard.press('ControlOrMeta+I');
		await page.keyboard.type(' key');
		for (let at = 0; at < 3; at++) await page.keyboard.press('Shift+ArrowLeft');
		await page.keyboard.press('ControlOrMeta+K');
		await expect(page.getByRole('textbox', { name: 'Address' })).toBeFocused();
		await page.keyboard.type('example.com/key');
		await page.keyboard.press('Enter');
		await expect(editor(page)).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await page.keyboard.type('.');
		await page.keyboard.press('Enter');
		await button(page, 'List').click();
		await page.keyboard.type('One long');
		await page.keyboard.press('Enter');
		await page.keyboard.type('One short');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await button(page, 'Numbered list').click();
		await page.keyboard.type('Ring');
		await page.keyboard.press('Enter');
		await page.keyboard.type('Wait');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await paste(
			page,
			'<p>Ask the <a href="javascript:alert(1)">office</a> and <span onclick="alert(1)">the desk</span>.</p>'
		);
		await expect(editor(page).getByRole('link')).toHaveText(['key']);
		await toggle(page).click();
		await expect(editor(page)).toHaveValue(WRITTEN);
		await toggle(page).click();
		await expect(editor(page).getByRole('listitem')).toHaveText([
			'One long',
			'One short',
			'Ring',
			'Wait'
		]);
		await editor(page).focus();
		await page.keyboard.press('Tab');
		await expect(cost(page)).toBeFocused();
		await button(page, 'Save').click();
		await expect(page.getByRole('dialog', { name: DIALOG })).toHaveCount(0);
		const details = await Effect.runPromise(demo.client.RepairDetails({ id: target.id }));
		expect(details?.record.description).toBe(WRITTEN);
		if (width === 390) {
			await button(page, 'More actions').click();
			await page.getByRole('menuitem', { name: 'Edit' }).click();
		} else await button(page, 'Edit').click();
		await expect(editor(page).getByRole('heading')).toHaveText('Before you come');
		await toggle(page).click();
		await expect(editor(page)).toHaveValue(WRITTEN);
	});

const WORD = `<html xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><style><!-- p.MsoNormal {margin:0cm;} @list l0:level1 {mso-level-number-format:bullet;} --></style></head><body lang=EN-GB><!--StartFragment--><h1><span lang=EN-GB>Wood shop<o:p></o:p></span></h1><p class=MsoNormal><span lang=EN-GB>Bring your <b>card</b>.<o:p></o:p></span></p>${[
	['l0 level1 lfo1', '·', 'Safety glasses'],
	['l0 level2 lfo1', 'o', 'Clear ones'],
	['l0 level1 lfo1', '·', 'Ear protection'],
	['l1 level1 lfo2', '1.', 'Ring'],
	['l1 level1 lfo2', '2.', 'Wait']
]
	.map(
		([list, marker, text]) =>
			`<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:${list}'><![if !supportLists]><span lang=EN-GB style='font-family:Symbol;mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span><![endif]><span lang=EN-GB>${text}<o:p></o:p></span></p>`
	)
	.join('')}<!--EndFragment--></body></html>`;

const MAIL =
	'<div dir="ltr">Hello,<div><br></div><div>the <span style="font-weight:700">key</span> is at the <a href="mailto:desk@example.com">desk</a>.</div><ol><li>Ring</li></ol></div>';

const WEB =
	'<meta charset="utf-8"><b style="font-weight:normal;"><h3>Opening hours</h3><p dir="ltr"><span style="font-weight:400;font-style:italic">Daily</span><img src="https://example.com/x.png"> from <a href="//evil.example">nine</a> <a href="file:///etc/passwd">to</a> five</p></b>';

for (const [source, html, markdown] of [
	[
		'Word',
		WORD,
		'## Wood shop\n\nBring your **card**.\n\n- Safety glasses\n  - Clear ones\n- Ear protection\n\n1. Ring\n2. Wait'
	],
	['a mail', MAIL, 'Hello,\n\nthe **key** is at the [desk](mailto:desk@example.com).\n\n1. Ring'],
	['a web page', WEB, '### Opening hours\n\n*Daily* from nine to five']
] as const)
	test(`a paste from ${source} keeps headings, lists, bold text and safe links only`, async ({
		page,
		start
	}) => {
		await open(page, await start(withText('')), { path: FORM });
		await ready(page);
		await editor(page).click();
		await paste(page, html);
		await toggle(page).click();
		await expect(editor(page)).toHaveValue(markdown);
	});

test('the toolbar is one stop, arrow keys move in it, and Tab leaves the text', async ({
	page,
	start
}) => {
	await open(page, await start(withText('Bring **two** ladders.')), { path: FORM });
	await ready(page);
	await expect(keys(page)).toBeHidden();
	await editor(page).getByText('two').click();
	await expect(keys(page)).toBeVisible();
	const bold = button(page, 'Bold');
	await expect(bold).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Shift+Tab');
	const style = page.getByRole('combobox', { name: 'Paragraph style' });
	await expect(style).toBeFocused();
	await expect(keys(page)).toBeHidden();
	await page.keyboard.press('ArrowRight');
	await expect(bold).toBeFocused();
	await page.keyboard.press('Space');
	await expect(bold).toHaveAttribute('aria-pressed', 'false');
	await expect(bold).toBeFocused();
	for (const name of ['Italic', 'List', 'Numbered list', 'Link', 'Show Markdown']) {
		await page.keyboard.press('ArrowRight');
		await expect(button(page, name)).toBeFocused();
	}
	await page.keyboard.press('Shift+Tab');
	await expect(page.getByRole('combobox', { name: 'Room' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(button(page, 'Show Markdown')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(editor(page)).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(cost(page)).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(editor(page)).toBeFocused();
});

test('every button of the toolbar stands inside the box on a small phone', async ({
	page,
	start
}) => {
	const demo = await start(withText('### Afterwards'));
	await open(page, demo, { path: FORM });
	await ready(page);
	await editor(page).click();
	const bar = page.getByRole('toolbar', { name: 'Format' });
	await expect(bar.getByRole('combobox')).toHaveText('Subheading');
	for (const width of [390, 375, 360, 320]) {
		await page.setViewportSize({ width, height: 700 });
		await expect
			.poll(() => bar.evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth))
			.toBe(0);
	}
});

test('a tap into the text on a phone sets the caret where the finger is', async ({
	browser,
	start
}) => {
	const demo = await start(withText('Ring first.\n\nWait here.\n\nCome in.'));
	const viewport = { width: 390, height: 844 };
	const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await open(page, demo, { path: FORM });
	await ready(page);
	await editor(page).getByText('Wait here.').tap();
	await expect(editor(page)).toBeFocused();
	await page.keyboard.type(' Then knock.');
	await expect(editor(page).locator('p')).toHaveText([
		'Ring first.',
		'Wait here. Then knock.',
		'Come in.'
	]);
	await context.close();
});

const placeOf = (page: Page, line: string) =>
	editor(page).evaluate((node, line) => {
		const topOf = () => {
			if (!(node instanceof HTMLTextAreaElement)) {
				const found = [...node.children].find(({ textContent }) => textContent.startsWith(line));
				return found?.getBoundingClientRect().top ?? NaN;
			}
			const { lineHeight, paddingTop } = getComputedStyle(node);
			const above = node.value.slice(0, node.value.indexOf(line)).split('\n').length - 1;
			const first = node.getBoundingClientRect().top + parseFloat(paddingTop);
			return first + above * parseFloat(lineHeight);
		};
		const [left, top] = [node.getBoundingClientRect().left + 20, topOf()];
		return { top, isSeen: node.contains(document.elementFromPoint(left, top + 10)) };
	}, line);

for (const width of [1440, 390])
	test.describe(`in a long text at ${width} px`, () => {
		const lines = Array.from({ length: 40 }, (_, at) => `Line ${at + 1} **is** here.`);
		test.use({ viewport: { width, height: 844 }, hasTouch: true });

		const openAt = async (page: Page, demo: Parameters<typeof open>[1], name: string) => {
			await open(page, demo, { path: FORM });
			await ready(page);
			const line = editor(page).getByText(name, { exact: true });
			await line.evaluate((node) => node.scrollIntoView({ block: 'center' }));
			return line;
		};
		const press = async (page: Page) => {
			const { x, y, width, height } = (await toggle(page).boundingBox())!;
			await page.touchscreen.tap(x + width / 2, y + height / 2);
		};
		const staysAt = async (page: Page, line: string, top: number) => {
			await expect.poll(async () => (await placeOf(page, line)).isSeen).toBe(true);
			expect(Math.abs((await placeOf(page, line)).top - top)).toBeLessThan(3);
		};

		test('a person writes on at the same word when they go to Markdown and back', async ({
			page,
			start
		}) => {
			const demo = await start(withText(lines.join('\n\n')));
			const line = await openAt(page, demo, 'Line 25 is here.');
			await line.tap();
			await page.keyboard.press('End');
			const { top } = await placeOf(page, 'Line 25');
			await press(page);
			await expect(editor(page)).toHaveValue(/^Line 1 \*\*is\*\* here\./);
			await expect(editor(page)).toBeFocused();
			await staysAt(page, 'Line 25', top);
			await page.keyboard.type(' Ring');
			await expect(editor(page)).toHaveValue(/Line 25 \*\*is\*\* here\. Ring\n/);
			await press(page);
			await expect(page.locator('textarea')).toHaveCount(0);
			await staysAt(page, 'Line 25', top);
			await page.keyboard.type(' twice.');
			await expect(editor(page).locator('p').nth(24)).toHaveText('Line 25 is here. Ring twice.');
		});

		test('a person reads on at the same line when they go to Markdown and back', async ({
			page,
			start
		}) => {
			const demo = await start(withText(lines.join('\n\n')));
			const line = await openAt(page, demo, 'Line 12 is here.');
			await line.tap();
			const lastLine = editor(page).getByText('Line 33 is here.', { exact: true });
			await lastLine.evaluate((node) => node.scrollIntoView({ block: 'center' }));
			const seen = () =>
				Promise.all(lines.map((_, at) => placeOf(page, `Line ${at + 1} `))).then(
					(places) => places.findIndex(({ isSeen }) => isSeen) + 1
				);
			const first = await seen();
			for (const shown of [1, 0]) {
				await press(page);
				await expect(page.locator('textarea')).toHaveCount(shown);
				await expect.poll(seen).toBe(first);
			}
		});
	});

test('a link asks for an address it can open, changes and leaves again', async ({
	page,
	start
}) => {
	await open(page, await start(withText('Ask [the desk](/desk) first.')), { path: FORM });
	await ready(page);
	const address = page.getByRole('textbox', { name: 'Address' });
	await editor(page).getByText('the desk').click();
	await button(page, 'Link').click();
	await expect(address).toHaveValue('/desk');
	await address.fill('javascript:alert(1)');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toHaveText(
		'Enter a web address, an email address or a path like /rooms.'
	);
	await address.fill('desk@example.com');
	await button(page, 'Change link').click();
	await expect(editor(page)).toBeFocused();
	await expect(editor(page).getByRole('link')).toHaveAttribute('href', 'mailto:desk@example.com');
	await page.keyboard.press('ControlOrMeta+K');
	await expect(address).toHaveValue('mailto:desk@example.com');
	await page.keyboard.press('Escape');
	await expect(address).toBeHidden();
	await expect(editor(page)).toBeFocused();
	await page.keyboard.press('ControlOrMeta+K');
	await button(page, 'Remove link').click();
	await expect(editor(page).getByRole('link')).toHaveCount(0);
	await toggle(page).click();
	await expect(editor(page)).toHaveValue('Ask the desk first.');
});

test('each text of the demo comes back from the editor as it was', async ({ page, start }) => {
	await open(page, await start(few), { path: '/repairs' });
	const kept = set.repairs.filter(({ archived }) => !archived);
	const texts = new Map(kept.map(({ id, description }) => [description, id]));
	expect(texts.size).toBeGreaterThan(3);
	for (const [text, id] of texts) {
		await visit(page, `/repairs/${id}/edit`);
		await ready(page);
		await editor(page).click();
		await page.keyboard.press('ControlOrMeta+End');
		await page.keyboard.type('!');
		await toggle(page).click();
		await expect(editor(page)).toHaveValue(`${text}!`);
	}
});

test('a text in the style of another editor keeps its bytes until somebody changes it', async ({
	page,
	start
}) => {
	const text = '* one\n* two\n\nA __bold__ line\nwrapped by hand  ';
	await open(page, await start(withText(text)), { path: FORM });
	await ready(page);
	await editor(page).click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.type('!');
	await expect(page.getByText('1 unsaved change')).toBeVisible();
	await page.keyboard.press('Backspace');
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	await toggle(page).click();
	await expect(editor(page)).toHaveValue(text);
	await toggle(page).click();
	await editor(page).click();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Undo brings back what the person typed after they took the value of somebody else', async ({
	page,
	start
}) => {
	const demo = await start(withText('Bring a ladder.'));
	await open(page, demo, { path: FORM });
	await ready(page);
	await editor(page).click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.insertText(' Mine.');
	const changes = { description: '- Theirs' };
	await Effect.runPromise(demo.client.UpdateRepair({ id: target.id, revision: 1, changes }));
	await button(page, 'Save').click();
	await expect(page.getByRole('alert')).toHaveText(/ changed it to Theirs while you typed\.$/);
	await expect(editor(page)).toBeFocused();
	await expect(editor(page)).toHaveText('Bring a ladder. Mine.');
	await button(page, 'Use theirs for description').click();
	await expect(editor(page).getByRole('listitem')).toHaveText('Theirs');
	await expect(editor(page)).toBeFocused();
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	await page.keyboard.press('ControlOrMeta+Z');
	await expect(editor(page)).toHaveText('Bring a ladder. Mine.');
	await page.keyboard.press('ControlOrMeta+Z');
	await expect(editor(page)).toHaveText('Bring a ladder.');
});

const heldEditor = () => {
	const { promise, resolve } = Promise.withResolvers<'loads'>();
	return { editor: () => promise, release: () => resolve('loads') };
};

test('a list and a record wait for no editor, and its form keeps text, place and focus until it is there', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 600 });
	const { editor: held, release } = heldEditor();
	await open(page, await start(few), { path: '/repairs', editor: held });
	await page.getByRole('link', { name: target.title }).first().click();
	await expect(page.getByRole('heading', { name: 'Before the technician comes' })).toBeVisible();
	await button(page, 'Edit').click();
	await expect(editor(page).getByRole('listitem')).toHaveCount(3);
	await expect(page.getByRole('toolbar', { name: 'Format' })).toHaveCount(0);
	await firstFocus(page);
	await editor(page).getByRole('listitem').first().click();
	await cost(page).scrollIntoViewIfNeeded();
	const placeOf = async (input: Locator) => {
		const box = await input.boundingBox();
		return [box?.y, box?.height];
	};
	const places = async () => [await placeOf(editor(page)), await placeOf(cost(page))];
	const before = await places();
	release();
	await expect(page.getByRole('toolbar', { name: 'Format' })).toBeVisible();
	expect(await places()).toEqual(before);
	await expect(editor(page)).toBeFocused();
	await page.keyboard.type('Now: ');
	await expect(editor(page).getByRole('heading').first()).toHaveText(
		'Now: Before the technician comes'
	);
});

test('a person who comes before the editor reads that it is still loading', async ({
	page,
	start
}) => {
	const { editor: held, release } = heldEditor();
	await open(page, await start(withText('')), { path: FORM, editor: held });
	await firstFocus(page);
	await editor(page).click();
	const waits = page.getByRole('status').filter({ hasText: 'Loading the editor...' });
	await expect(waits).toBeInViewport({ ratio: 1 });
	await expect(editor(page)).toHaveAccessibleDescription(/Loading the editor\.\.\.$/);
	release();
	await expect(waits).toHaveCount(0);
	await expect(editor(page)).toBeFocused();
	await page.keyboard.type('Bring a ladder.');
	await expect(editor(page)).toHaveText('Bring a ladder.');
});

for (const [who, person, loads] of [
	['who may edit it', '1', true],
	['who may only read it', '10', false]
] as const)
	test(`the page of a record ${loads ? 'loads' : 'leaves out'} the editor for a person ${who}`, async ({
		page,
		start
	}) => {
		let asked = 0;
		const editor = async () => {
			asked += 1;
			return 'loads' as const;
		};
		const { roomId, name } = manifest.R4;
		const { settled } = await open(page, await start(few), {
			path: `/rooms/${roomId}`,
			person,
			editor
		});
		await expect(page.getByRole('heading', { name })).toBeVisible();
		if (loads) await expect.poll(() => asked).toBe(1);
		await settled();
		expect(asked).toBe(loads ? 1 : 0);
	});

test('a text with a table opens as Markdown and keeps the focus', async ({ page, start }) => {
	const table = '| Room | Key |\n| - | - |\n| Lab | 7 |';
	const { editor: held, release } = heldEditor();
	await open(page, await start(withText(table)), { path: PAGE, editor: held });
	await button(page, 'Edit').click();
	await firstFocus(page);
	await editor(page).getByRole('cell', { name: 'Lab' }).click();
	release();
	await expect(page.getByRole('toolbar', { name: 'Format' })).toBeVisible();
	await expect(editor(page)).toHaveValue(table);
	await expect(editor(page)).toBeFocused();
	await expect(editor(page)).toHaveAccessibleDescription(/This text has a table, which/);
	await expect(toggle(page)).toBeDisabled();
	await expect(button(page, 'Bold')).toBeDisabled();
});

test('without the editor a person still changes the Markdown', async ({ page, start }) => {
	await open(page, await start(withText('Bring *two* ladders.')), {
		path: PAGE,
		editor: async () => 'fails'
	});
	await button(page, 'Edit').click();
	const plain = editor(page).and(page.locator('textarea'));
	await expect(plain).toHaveValue('Bring *two* ladders.');
	await plain.fill('Bring *three* ladders.');
	await button(page, 'Save').click();
	await expect(page.getByRole('dialog', { name: DIALOG })).toHaveCount(0);
	await expect(page.getByRole('definition').getByText('Bring three ladders.')).toBeVisible();
});

for (const width of [1440, 390])
	test(`a record shows seven lines of a formatted text and opens the rest at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const lines = Array.from({ length: 9 }, (_, at) => `- Line ${at + 1}`);
		await open(page, await start(withText(lines.join('\n'))), { path: PAGE });
		const items = page.getByRole('definition').getByRole('listitem').filter({ hasText: /^Line/ });
		await expect(items.nth(6)).toBeInViewport({ ratio: 0.9 });
		const heightOf = () =>
			items.first().evaluate((item) => item.closest('.formatted')?.clientHeight ?? 0);
		const closed = await heightOf();
		await button(page, 'Show all').click();
		await expect.poll(heightOf).toBeGreaterThan(closed);
		await button(page, 'Show less').click();
		await expect.poll(heightOf).toBe(closed);
	});

const watchPlaces = async (page: Page, { of, once }: { of: string; once: string }) => {
	const watched = await page.evaluateHandle(
		({ of, once }) => {
			const tops = new Set<number>();
			const look = () => {
				requestAnimationFrame(look);
				if (!document.body.textContent.includes(once)) return;
				const row = [...document.querySelectorAll('dt')].find((each) => each.textContent === of);
				if (row) tops.add(row.getBoundingClientRect().top);
			};
			look();
			return tops;
		},
		{ of, once }
	);
	return () =>
		watched.evaluate(async (tops) => {
			for (let frames = 0; frames < 3; frames += 1)
				await new Promise((drawn) => requestAnimationFrame(drawn));
			return [...tops];
		});
};

for (const width of [1440, 390])
	test(`a long text stands with its button from the first picture, and nothing below it moves at ${width} px`, async ({
		page,
		start
	}) => {
		const lines = Array.from({ length: 9 }, (_, at) => `- Line ${at + 1}`).join('\n');
		const demo = await start(withText('Bring a ladder.'));
		await page.setViewportSize({ width, height: 900 });
		await open(page, demo, { path: '/repairs' });
		const record = page.getByRole('link', { name: target.title, exact: true }).first();
		await record.click();
		await expect(page.getByText('Bring a ladder.')).toBeVisible();
		const changed = await watchPlaces(page, { of: 'Created', once: 'Line 9' });
		await Effect.runPromise(
			demo.client.UpdateRepair({ id: target.id, revision: 1, changes: { description: lines } })
		);
		await expect(button(page, 'Show all')).toBeVisible();
		expect(await changed()).toHaveLength(1);
		await page.goBack();
		await expect(button(page, 'Show all')).toHaveCount(0);
		const opened = await watchPlaces(page, { of: 'Created', once: 'Line 9' });
		await record.click();
		await expect(button(page, 'Show all')).toBeVisible();
		expect(await opened()).toHaveLength(1);
	});

test('a text that a narrower window cuts gets its button', async ({ page, start }) => {
	const text = 'Bring a ladder and a lamp. '.repeat(18).trim();
	await open(page, await start(withText(text)), { path: PAGE });
	await expect(page.getByText(text)).toBeVisible();
	await expect(button(page, 'Show all')).toHaveCount(0);
	await page.setViewportSize({ width: 390, height: 900 });
	await expect(button(page, 'Show all')).toBeVisible();
});

test('a short text has no link to open it, HTML stays text, and only a safe address is a link', async ({
	page,
	start
}) => {
	const text =
		'<img src=x onerror=alert(1)> [run](javascript:alert(1)) [call](tel:+1) [away](//evil.example) [rooms](/rooms) [mail](mailto:desk@example.com)';
	await open(page, await start(withText(text)), { path: PAGE });
	const shown = page.getByRole('definition').filter({ hasText: 'onerror' });
	await expect(shown).toContainText('<img src=x onerror=alert(1)>');
	await expect(shown).toContainText('run');
	await expect(shown.getByRole('link')).toHaveText(['rooms', 'mail']);
	await expect(button(page, 'Show all')).toHaveCount(0);
});

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { DIST } from '../src/testing/dist.ts';
import { firstFocus, open, set, test, write } from './demo.ts';

const ORIGIN = 'http://localhost';

const HREF = 'https://example.com/';
const NOTE = '<span class="sr-only"> (opens in a new tab)</span>';
const MAIL = '<span class="sr-only"> (opens your mail app)</span>';
const link = (href: string, text: string) =>
	`<a href="${href}" target="_blank" rel="noopener noreferrer">${text}${NOTE}</a>`;
const NOTHING = '<p class="text-muted-foreground">No text to show</p>';

const ATTACKS: ReadonlyArray<readonly [markup: string, left: string]> = [
	['<script>hit()</script>', NOTHING],
	['<img src=x onerror=hit()>', NOTHING],
	['x<script>hit()</script><style>* { display: none }</style>', 'x'],
	['<svg onload=hit()><a href="javascript:hit()"><text>x</text></a></svg>', NOTHING],
	['<math><mi//xlink:href="data:x,<script>hit()</script>">', NOTHING],
	['<iframe srcdoc="<script>parent.hit()</script>"></iframe>', NOTHING],
	['<a href="javascript:hit()">x</a>', 'x'],
	['<a href=" java\nscript:hit()">x</a>', 'x'],
	['<a href="data:text/html,<script>hit()</script>">x</a>', 'x'],
	[
		`<a href="${HREF}" onclick="hit()" style="position:fixed;inset:0" ping="https://tracker.example/x" target="_self" download>x</a>`,
		link(HREF, 'x')
	],
	[
		'<p style="background:url(https://tracker.example/x)" class="fixed inset-0" id="app">x</p>',
		'<p>x</p>'
	],
	[
		'<form action="https://evil.example"><input name="password" autofocus onfocus=hit()><button>x</button></form>y',
		'<div></div>y'
	],
	['<noscript><p title="</noscript><img src=x onerror=hit()>">', NOTHING],
	['<template><img src=x onerror=hit()></template>', NOTHING],
	[
		'<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=hit()&gt;">',
		NOTHING
	],
	['<base href="https://evil.example/"><a href="/x">x</a>', 'x'],
	[
		'<object data="data:text/html,<script>hit()</script>"></object><embed src="javascript:hit()">',
		NOTHING
	],
	[
		'<link rel=stylesheet href="https://tracker.example/x.css"><meta http-equiv=refresh content="0;url=javascript:hit()">',
		NOTHING
	],
	[
		'<video src="https://tracker.example/v"><source onerror=hit()></video><details open ontoggle=hit()>x</details>',
		'<div>x</div>'
	],
	['<body onload=hit()><script src="https://evil.example/x.js"></script>x', 'x'],
	['<a href="//evil.example">x</a> <a href="file:///etc/passwd">y</a>', 'x y'],
	['<constructor onclick=hit()>x</constructor><__proto__>', 'x&lt;__proto__&gt;'],
	['<style>@import "https://tracker.example/x"; * { display: none }</style>x', 'x'],
	['<fieldset name="nextSibling" form="f"><form id="f"></form></fieldset>x', '<div></div>x'],
	['<form>x<input name="nextSibling"><input name="firstChild"></form>y', '<div>x</div>y'],
	[
		'<div><form>x<input name="localName"><input name="parentNode"></form></div>y',
		'<div><div>x</div></div>y'
	],
	['x<img name="close"><img name="body"><form name="body">y</form>', 'x<div>y</div>'],
	[`x<img name="write"><embed name="open">${' '.repeat(400)}y`, `x${' '.repeat(400)}y`]
];

const TEXTS: ReadonlyArray<readonly [markup: string, shown: string, words: string]> = [
	[
		`<h1>Mugs</h1><p>Two <b>big</b><br>ones, see <a href="${HREF}a?b=1&amp;c=2">the list</a>.</p>`,
		`<h2>Mugs</h2><p>Two <b>big</b><br>ones, see ${link(`${HREF}a?b=1&amp;c=2`, 'the list')}.</p>`,
		'Mugs Two big ones, see the list.'
	],
	[
		'<a href="http://example.com">Shop</a> <a href="mailto:a@example.com">Write</a>',
		`${link('http://example.com/', 'Shop')} <a href="mailto:a@example.com">Write${MAIL}</a>`,
		'Shop Write'
	],
	[
		'<div class="x">One<div>Two</div></div><span>3 &lt; 4</span>',
		'<div>One<div>Two</div></div>3 &lt; 4',
		'One Two 3 < 4'
	],
	[
		'<ul><li>one<li>two</ul><strike>9</strike> <del>8</del>',
		'<ul><li>one</li><li>two</li></ul><s>9</s> <s>8</s>',
		'one two 9 8'
	],
	[
		'<table><tr><th>Size</th><td>Large</td></tr></table>',
		'<div>Size</div><div>Large</div>',
		'Size Large'
	],
	['Only 3 < 4 & "words"', 'Only 3 &lt; 4 &amp; "words"', 'Only 3 < 4 & "words"']
];

const display = (page: Page, at: number) =>
	page.locator(`[data-part=blurb-display-${at}] .formatted`);
const cell = (page: Page, at: number) => page.locator(`[data-part=blurb-cell-${at}]`);

const show = async (page: Page, texts: readonly string[], headers = {}) => {
	await page.route('**/*', (route) => {
		const { origin, pathname } = new URL(route.request().url());
		return origin === ORIGIN && /^\/(assets|e2e\/markup)/.test(pathname)
			? route.fulfill({ path: join(DIST, pathname), headers })
			: route.fulfill({ contentType: 'text/javascript', body: 'hit()' });
	});
	await page.goto(`${ORIGIN}/e2e/markup.html`);
	await page.waitForFunction(() => 'show' in window);
	await page.waitForLoadState('networkidle');
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));
	await page.evaluate((texts) => {
		const shared = window as unknown as {
			hits: number;
			hit(): void;
			show(texts: readonly string[]): void;
		};
		shared.hits = 0;
		shared.hit = () => void (shared.hits += 1);
		shared.show(texts);
	}, texts);
	await expect(display(page, texts.length - 1)).toBeVisible();
	return requests;
};

for (const engine of ['chromium', 'webkit'] as const)
	base(
		`no text runs, loads or leaves more than its words and links in ${engine}`,
		async ({ playwright }) => {
			const browser = await playwright[engine].launch({ args: [], ignoreDefaultArgs: false });
			const page = await browser.newPage();
			const requests = await show(
				page,
				ATTACKS.map(([markup]) => markup)
			);
			for (const [at, [markup, left]] of ATTACKS.entries())
				expect.soft(await display(page, at).innerHTML(), markup).toBe(left);
			const hits = await page.evaluate(async () => {
				for (const element of document.querySelectorAll<HTMLElement>('.formatted *')) {
					element.addEventListener('click', (event) => event.preventDefault());
					element.click();
					element.focus();
				}
				await new Promise((done) => setTimeout(done, 300));
				return (window as unknown as { hits: number }).hits;
			});
			expect(hits).toBe(0);
			expect(requests).toEqual([]);
			const unsafe = await page.evaluate(async (markup) => {
				document.body.innerHTML = markup;
				await new Promise((done) => setTimeout(done, 300));
				return (window as unknown as { hits: number }).hits;
			}, ATTACKS[1]?.[0] ?? '');
			expect(unsafe).toBe(1);
			await browser.close();
		}
	);

base('a text keeps its headings, lists and links, and a list shows its words', async ({ page }) => {
	await show(
		page,
		TEXTS.map(([markup]) => markup)
	);
	for (const [at, [markup, shown, words]] of TEXTS.entries()) {
		expect.soft(await display(page, at).innerHTML(), markup).toBe(shown);
		await expect.soft(cell(page, at), markup).toHaveText(words, { useInnerText: false });
	}
});

const CUT = 'The rest of this text has too many tags to show here.';

const bold = (count: number) => Array.from({ length: count }, (_, at) => `<b a=${at}>`).join('');

base('tags inside each other and very long texts leave the page usable', async ({ page }) => {
	const cut = [
		'<b>'.repeat(5000),
		'<a><div>'.repeat(20_000),
		`<p>${bold(250)}</p>${'<p>x'.repeat(40_000)}`,
		`<template><p>${bold(90)}</p>${'<p>x'.repeat(4000)}</template>`,
		'<!>'.repeat(66_000),
		'a<!>'.repeat(50_000)
	];
	const whole = [
		`<p>${'The harbour lies <b>quiet</b> until the morning. '.repeat(2)}</p>`.repeat(1600),
		`${'<span>'.repeat(90)}Open until 5.`
	];
	const started = Date.now();
	await show(page, [...cut, ...whole]);
	const closed = page.locator('[data-part^=blurb-display] [aria-expanded=false]');
	for (let left = await closed.count(); left > 0; left -= 1) await closed.first().click();
	expect(Date.now() - started).toBeLessThan(15_000);
	for (const at of cut.keys())
		await expect.soft(display(page, at), cut[at]?.slice(0, 20)).toContainText(CUT);
	await expect(display(page, cut.length).locator('p')).toHaveCount(1600);
	await expect(display(page, cut.length)).not.toContainText(CUT);
	await expect(display(page, cut.length + 1)).toHaveText('Open until 5.');
	await expect(cell(page, cut.length)).toHaveText(/^The harbour lies quiet until .*…$/);
});

base('a site that forbids text as HTML shows the tags', async ({ page }) => {
	const headers = { 'content-security-policy': "require-trusted-types-for 'script'" };
	const requests = await show(page, ['<b>x</b><img src=x>'], headers);
	await expect(display(page, 0)).toHaveText('<b>x</b><img src=x>');
	await expect(cell(page, 0)).toHaveText('<b>x</b><img src=x>');
	expect(requests).toEqual([]);
});

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [kitchen] = set.locations as [(typeof set.locations)[number]];
const PAGE = `/locations/${kitchen.id}`;
const TITLE = 'Text of the old website';
const input = (page: Page) => page.getByRole('textbox', { name: TITLE });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shown = (page: Page) => page.getByRole('definition').locator('.formatted');

for (const width of [1440, 390])
	test(`a person reads the text, changes its HTML and finds words in the history at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const demo = await start(few);
		await open(page, demo, { path: PAGE });
		await expect(shown(page).getByRole('heading')).toHaveText('A kitchen for everybody');
		await expect(shown(page)).not.toContainText('track');
		const rules = shown(page).getByRole('link', { name: 'rules of the kitchen' });
		await expect(rules).toHaveAttribute('href', 'https://northwharf.example/kitchen?from=old');
		await button(page, 'Edit').click();
		await expect(input(page)).toHaveValue(kitchen.oldText);
		const text = '\n  <p>Closed <i>today</i>.</p><script>track()</script>\n\n';
		await write(input(page), text);
		await button(page, 'Save').click();
		await expect(input(page)).toHaveCount(0);
		await expect(shown(page).locator('i')).toHaveText('today');
		await expect(
			page.getByText(/^Text of the old website A kitchen for everybody Cook/)
		).toHaveText(/changed to Closed today\.$/);
		const details = await Effect.runPromise(demo.client.LocationDetails({ id: kitchen.id }));
		expect(details?.record.oldText).toBe(text);
	});

test('a person who may only read the text sees it formatted, and all of it in the form', async ({
	page,
	start
}) => {
	const reception = set.persons.find(({ role }) => role === 'reception');
	await open(page, await start(few), { path: PAGE, person: reception?.id ?? '' });
	await expect(shown(page).getByRole('listitem')).toHaveCount(2);
	await button(page, 'Edit').click();
	await firstFocus(page);
	await expect(input(page)).toHaveValue(kitchen.oldText);
	await expect(input(page)).not.toBeEditable();
});

test('without the code that cleans it a text stays plain, tags included', async ({
	page,
	start
}) => {
	await open(page, await start(few));
	await page.route('**/*.js', async (route) => {
		const code = await readFile(join(DIST, new URL(route.request().url()).pathname), 'utf8');
		return code.includes(CUT) ? route.abort() : route.fallback();
	});
	await page.goto(`${ORIGIN}${PAGE}`);
	await expect(shown(page)).toContainText('<h1>A kitchen for everybody</h1>');
	await expect(shown(page).locator('*')).toHaveCount(0);
});

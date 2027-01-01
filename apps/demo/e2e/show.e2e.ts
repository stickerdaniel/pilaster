import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, set, tabTo, test } from './demo.ts';

const [first] = set.parts as [(typeof set.parts)[number]];
const NAMES = ['Anchor', 'Bracket', 'Clamp', 'Dowel'];
const four = {
	...set,
	quotes: [],
	bookings: set.bookings.slice(0, 8),
	repairs: [],
	parts: NAMES.map((name, index) => ({
		...first,
		id: name.toLowerCase(),
		name,
		price: name === 'Dowel' ? null : 5 + index,
		internal: true
	}))
};
const SHOW = 'Show to everybody';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const titles = (page: Page) => page.locator('tbody tr').getByRole('link');
const dialog = (page: Page) => page.locator('[role=dialog]:not([data-slot=toast])');
const messages = (page: Page) => page.locator('[data-slot=toast]');
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const commands = (page: Page) => {
	const sent: string[] = [];
	page.on('request', (request) => {
		const body = request.postData() ?? '';
		if (body.includes('"tag":"ShowPart"')) sent.push(body);
	});
	return sent;
};
const commandIdsIn = (sent: readonly string[]) =>
	sent.map((body) => /"commandId":"([^"]+)"/.exec(body)?.[1]);
const showFromRow = async (page: Page, name: string) => {
	await tabTo(button(page, `Actions for ${name}`));
	await page.keyboard.press('Enter');
	const item = page.getByRole('menuitem', { name: SHOW });
	await expect(page.getByRole('menuitem').first()).toBeFocused();
	while (!(await item.evaluate((node) => node === document.activeElement)))
		await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
};
const spokenIn = (page: Page, text: string) =>
	page.evaluate(
		(text) =>
			[...document.querySelectorAll('[aria-live], [role=status], [role=alert]')].filter(
				(region) => region.getAttribute('aria-live') !== 'off' && region.textContent?.includes(text)
			).length,
		text
	);

for (const width of [1440, 390]) {
	test(`the keyboard runs it from a row at ${width} px, and the focus stays while the row moves`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(four), { path: '/parts?sort=internal.desc' });
		await expect(titles(page)).toHaveText(['Dowel', 'Clamp', 'Bracket', 'Anchor']);
		await showFromRow(page, 'Clamp');
		await expect(messages(page)).toHaveText('Clamp is shown to everybody');
		await expect(titles(page)).toHaveText(['Dowel', 'Bracket', 'Anchor', 'Clamp']);
		await expect(button(page, 'Actions for Clamp')).toBeFocused();
		await expect(dialog(page)).toHaveCount(0);
		expect(await spokenIn(page, 'Clamp is shown to everybody')).toBe(1);
		await expect(messages(page)).toBeInViewport({ ratio: 1 });
	});

	test(`the next row has the focus at ${width} px once the row has left the list`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(four), { path: '/parts?internal=true' });
		await showFromRow(page, 'Bracket');
		await expect(titles(page)).toHaveText(['Anchor', 'Clamp', 'Dowel']);
		await expect(titles(page).filter({ hasText: 'Clamp' })).toBeFocused();
	});

	test(`without a connection the message is reached with F6 and tried again at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const demo = await start(four);
		await open(page, demo, { path: '/parts/anchor' });
		const sent = commands(page);
		await expect(button(page, SHOW)).toBeVisible();
		await Effect.runPromise(demo.cut);
		await tabTo(button(page, SHOW));
		await page.keyboard.press('Enter');
		await expect(button(page, SHOW)).toHaveAttribute('aria-busy', 'true');
		await expect(button(page, SHOW)).toBeFocused();
		await expect(messages(page)).toContainText('No answer yet');
		await expect(messages(page)).toContainText('No answer from the server');
		await expect(messages(page)).toBeInViewport({ ratio: 1 });
		await expect(button(page, SHOW)).toBeFocused();
		await Effect.runPromise(demo.restore);
		await page.keyboard.press('F6');
		await tabTo(button(page, 'Try again'));
		await page.keyboard.press('Enter');
		await expect(messages(page)).toHaveText('Anchor is shown to everybody');
		await expect(button(page, SHOW)).toHaveCount(0);
		await expect(heading(page)).toBeFocused();
		const ids = commandIdsIn(sent);
		expect(ids.length).toBeGreaterThan(1);
		expect(new Set(ids).size).toBe(1);
	});
}

test('a double click sends one command, and the focus goes to the heading with the button', async ({
	page,
	start
}) => {
	await open(page, await start(four), { path: '/parts/anchor' });
	const sent = commands(page);
	await button(page, SHOW).dblclick();
	await expect(messages(page)).toHaveText('Anchor is shown to everybody');
	await expect(button(page, SHOW)).toHaveCount(0);
	await expect(heading(page)).toBeFocused();
	expect(sent).toHaveLength(1);
});

test('two refusals stand in a dialog each, and the focus returns to the row', async ({
	page,
	start
}) => {
	const parts = four.parts.map((part) => ({ ...part, price: null }));
	const { answer } = await open(page, await start({ ...four, parts }), {
		path: '/parts',
		held: ['ShowPart']
	});
	await showFromRow(page, 'Anchor');
	await expect(page.getByRole('menuitem')).toHaveCount(0);
	await showFromRow(page, 'Bracket');
	answer();
	const reasons = dialog(page).getByRole('alert');
	await expect(reasons).toHaveCount(2);
	for (const left of [1, 0]) {
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toHaveCount(left);
	}
	await expect(button(page, 'Actions for Bracket')).toBeFocused();
	await expect(titles(page)).toHaveText(NAMES);
});

test('a message without an answer leaves with its close button, and the next click is a new command', async ({
	page,
	start
}) => {
	const demo = await start(four);
	const { settled } = await open(page, demo, { path: '/parts' });
	await expect(titles(page)).toHaveText(NAMES);
	await settled();
	const sent = commands(page);
	await button(page, 'Actions for Clamp').focus();
	await expect(button(page, 'Actions for Clamp')).toHaveAttribute('data-slot', 'button');
	await Effect.runPromise(demo.cut);
	await showFromRow(page, 'Clamp');
	await expect(messages(page)).toContainText('No answer from the server');
	await messages(page).getByRole('button', { name: 'Close' }).click();
	await expect(messages(page)).toHaveCount(0);
	await Effect.runPromise(demo.restore);
	await showFromRow(page, 'Clamp');
	await expect(messages(page)).toHaveText('Clamp is shown to everybody');
	expect(new Set(commandIdsIn(sent)).size).toBe(2);
});

test('a person who leaves the page while the action runs is asked first, and not after its answer', async ({
	page,
	start
}) => {
	const { answer } = await open(page, await start(four), {
		path: '/parts/anchor',
		held: ['ShowPart']
	});
	const sent = commands(page);
	const asked: string[] = [];
	page.on('dialog', async (question) => {
		asked.push(question.type());
		await question.dismiss();
	});
	await button(page, SHOW).click();
	await expect.poll(() => sent.length).toBe(1);
	const warning = page.waitForEvent('dialog');
	const left = page.evaluate(() => location.reload());
	await warning;
	await left;
	expect(asked).toEqual(['beforeunload']);
	answer();
	await expect(messages(page).first()).toContainText('Anchor is shown to everybody');
	await page.reload();
	await expect(heading(page)).toHaveText('Anchor');
	expect(asked).toHaveLength(1);
});

test('an action without inputs runs while the scripts of the other forms do not arrive', async ({
	page,
	start
}) => {
	const lost: string[] = [];
	await page.route(/\/assets\/(copied|part-lines)-/, (route) => {
		lost.push(route.request().url());
		return route.abort();
	});
	await open(page, await start(four), { path: '/parts/anchor' });
	await expect.poll(() => lost.length).toBeGreaterThan(1);
	await button(page, SHOW).click();
	await expect(messages(page)).toHaveText('Anchor is shown to everybody');
});

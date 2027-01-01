import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { DIST } from '../src/testing/dist.ts';
import { open, standsStill, tabTo, test, three, type Demo } from './demo.ts';
import { fingerOn } from './finger.ts';
import { button, EDIT, line, lines, question, withQuestions } from './questions.ts';
import { holdAnimations, holdShortTimers } from './stall.ts';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const handle = (page: Page, number: number) => button(page, `Move question ${number}`);
const steps = async (page: Page) => {
	const texts = await lines(page).allTextContents();
	return texts.map((text) => Number(/step (\d+)/.exec(text)?.[1]));
};
const expectSteps = (page: Page, order: readonly number[]) =>
	expect.poll(() => steps(page)).toEqual(order);
const said = (page: Page, text: string) =>
	expect(page.getByRole('status').filter({ hasText: text })).toHaveCount(1);
const status = (page: Page) => page.locator('[data-slot=sortable-list-status]');

const middleOf = async (page: Page, number: number) => {
	const box = await handle(page, number).boundingBox();
	if (!box) throw new Error(`question ${number} has no handle`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const placeOf = async (page: Page, step: number) => {
	const box = await lines(page)
		.filter({ hasText: `step ${step} done` })
		.boundingBox();
	if (!box) throw new Error(`step ${step} is not in the list`);
	return { top: box.y, middle: box.y + box.height / 2 };
};
const topOf = async (page: Page, step: number) => (await placeOf(page, step)).top;

const storedOrder = async ({ client }: Demo) => {
	const found = await Effect.runPromise(client.ChecklistDetails({ id: '1' }));
	return found?.record.questions?.map(({ id }) => Number(id.slice(1)));
};
const saved = async (page: Page, demo: Demo) => {
	await button(page, 'Save').click();
	await expect(button(page, 'Add question')).toHaveCount(0);
	return storedOrder(demo);
};

const clicksFromNow = async (page: Page) => {
	const clicks = await page.evaluateHandle(() => {
		const seen: Event[] = [];
		document.addEventListener('click', (click) => seen.push(click));
		return seen;
	});
	return () => clicks.evaluate((seen) => seen.length);
};
const liftByMouse = async (page: Page, number: number) => {
	const { x, y } = await middleOf(page, number);
	await page.mouse.move(x, y);
	await page.mouse.down();
	return (to: number) => page.mouse.move(x, to, { steps: 6 });
};
const dragBelow = async (page: Page, number: number, step: number) => {
	const { middle } = await placeOf(page, step);
	const move = await liftByMouse(page, number);
	await move(middle + 4);
	await page.mouse.up();
};

for (const width of [1440, 390])
	test.describe(`at ${width} px`, () => {
		test.use({ viewport: { width, height: 900 } });

		test('a mouse drags a question to its place, and one save stores the order', async ({
			page,
			start
		}) => {
			const demo = await start(withQuestions(4));
			await open(page, demo, { path: EDIT });
			const first = await topOf(page, 1);
			const { y } = await middleOf(page, 1);
			const to = (await placeOf(page, 3)).middle + 4;
			const move = await liftByMouse(page, 1);
			await move(to);
			const awayFrom = async (step: number, top: number) =>
				Math.abs((await topOf(page, step)) - top);
			await expect.poll(() => awayFrom(2, first)).toBeLessThanOrEqual(1);
			await expect.poll(() => awayFrom(1, first + to - y)).toBeLessThanOrEqual(1);
			const clicked = await clicksFromNow(page);
			await page.mouse.up();
			await expectSteps(page, [2, 3, 1, 4]);
			expect(await clicked()).toBe(0);
			await said(page, 'Is step 1 done? is now number 3 of 4.');
			await expect(page.getByText('Questions: order changed')).toBeVisible();
			expect(await saved(page, demo)).toEqual([2, 3, 1, 4]);
		});

		test('the keyboard sorts, and a person hears each step', async ({ page, start }) => {
			const demo = await start(withQuestions(4));
			await open(page, demo, { path: EDIT });
			await tabTo(handle(page, 2));
			await page.keyboard.press('Enter');
			await expect(status(page)).toHaveText(
				'Is step 2 done? lifted from number 2 of 4. The arrows move it, Enter places it, Escape puts it back.'
			);
			await page.keyboard.press('ArrowDown');
			await expect(status(page)).toHaveText('Is step 2 done? will go to number 3 of 4.');
			await page.keyboard.press('Home');
			await expect(status(page)).toHaveText('Is step 2 done? will go to number 1 of 4.');
			await page.keyboard.press('Escape');
			await expect(status(page)).toHaveText('Put back.');
			await expect(handle(page, 2)).toBeFocused();
			await expectSteps(page, [1, 2, 3, 4]);
			await page.keyboard.press('Space');
			await page.keyboard.press('End');
			await page.keyboard.press('Enter');
			await expectSteps(page, [1, 3, 4, 2]);
			await expect(status(page)).toHaveText('Placed.');
			await said(page, 'Is step 2 done? is now number 4 of 4.');
			await expect(handle(page, 4)).toBeFocused();
			expect(await saved(page, demo)).toEqual([1, 3, 4, 2]);
		});

		test('two clicks on two handles move a question', async ({ page, start }) => {
			await open(page, await start(withQuestions(4)), { path: EDIT });
			await handle(page, 4).click();
			await expect(handle(page, 4)).toBeFocused();
			await handle(page, 2).click();
			await expectSteps(page, [1, 4, 2, 3]);
			await expect(handle(page, 2)).toBeFocused();
		});
	});

test('an open question keeps its text, its focus and its caret when a move takes it along', async ({
	page,
	start
}) => {
	await open(page, await start(withQuestions(4)), { path: EDIT });
	await line(page, 'step 2').click();
	await question(page).click();
	await question(page).fill('Is step 2 done now?');
	await question(page).evaluate((input: HTMLInputElement) => input.setSelectionRange(3, 3));
	await button(page, 'Move question 2 down').evaluate((move: HTMLElement) => move.click());
	await expectSteps(page, [1, 3, 2, 4]);
	await expect(question(page)).toBeFocused();
	await page.keyboard.type('really ');
	await expect(question(page)).toHaveValue('Is really step 2 done now?');
	await standsStill(page);
	await dragBelow(page, 3, 4);
	await expectSteps(page, [1, 3, 4, 2]);
	await expect(question(page)).toHaveValue('Is really step 2 done now?');
	await tabTo(question(page));
	await page.keyboard.press('End');
	await page.keyboard.type('!');
	await expect(question(page)).toHaveValue('Is really step 2 done now?!');
});

test('"Move down" slides both questions, and opening one moves nothing by itself', async ({
	page,
	start
}) => {
	await open(page, await start(withQuestions(4)), { path: EDIT });
	await expect(handle(page, 1)).toBeVisible();
	await page.evaluate(() => {
		const { animate } = Element.prototype;
		const slid: string[] = [];
		Element.prototype.animate = function (...options) {
			if (this.matches('[data-sortable-item]')) slid.push(this.getAttribute('data-part') ?? '');
			return animate.apply(this, options);
		};
		Object.assign(window, { slid });
	});
	const slid = () => page.evaluate((): string[] => Reflect.get(window, 'slid'));
	await line(page, 'step 1').click();
	await expect(question(page)).toBeVisible();
	await page.evaluate(() => new Promise(requestAnimationFrame));
	expect(await slid()).toEqual([]);
	await button(page, 'Move question 1 down').click();
	await expectSteps(page, [2, 1, 3, 4]);
	await expect.poll(slid).toEqual(['q2', 'q1']);
});

test('only the handle lifts: a mouse selects text in an open question and leaves a removed one', async ({
	page,
	start
}) => {
	await open(page, await start(withQuestions(4)), { path: EDIT });
	await button(page, 'Actions for question 3').click();
	await page.getByRole('menuitem', { name: 'Remove' }).click();
	await expect(button(page, 'Restore Is step 3 done?')).toBeFocused();
	await line(page, 'step 1').click();
	const texts = [
		lines(page).getByText('characters left'),
		lines(page).getByText('Is step 3 done?')
	];
	for (const text of texts) {
		const box = await text.boundingBox();
		if (!box) throw new Error('the text is out of sight');
		await page.mouse.move(box.x + 2, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 4 });
		expect(await page.evaluate(() => String(getSelection()?.getRangeAt(0)))).not.toBe('');
		await page.mouse.move(box.x + 2, box.y + 200, { steps: 4 });
		await page.mouse.up();
	}
	await expectSteps(page, [1, 2, 3, 4]);
});

test('a drag to the end of a long list goes on over the bar with "Save" and past the last question', async ({
	page,
	start
}) => {
	const demo = await start(withQuestions(40));
	await open(page, demo, { path: EDIT });
	const { x } = await middleOf(page, 2);
	const move = await liftByMouse(page, 2);
	await move(880);
	const isSeen = () =>
		handle(page, 2).evaluate((handle, [x, y]) => handle.contains(document.elementFromPoint(x, y)), [
			x,
			880
		] as const);
	await expect.poll(isSeen).toBe(true);
	await expect.poll(async () => (await placeOf(page, 40)).middle).toBeLessThan(800);
	await page.mouse.up();
	const order = [1, ...Array.from({ length: 38 }, (_, at) => at + 3), 2];
	await expectSteps(page, order);
	expect(await saved(page, demo)).toEqual(order);
});

test.describe('on a phone', () => {
	test.use(PHONE);

	test('a finger drags a question by its handle', async ({ page, start, browserName }) => {
		const demo = await start(withQuestions(4));
		await open(page, demo, { path: EDIT });
		await handle(page, 4).scrollIntoViewIfNeeded();
		const { x, y } = await middleOf(page, 1);
		const way = (await placeOf(page, 3)).middle + 4 - y;
		const finger = await fingerOn(page, browserName, x, y);
		for (const part of [0.1, 0.4, 0.7, 1]) await finger.move(y + way * part);
		await expect
			.poll(async () => Math.abs((await middleOf(page, 1)).y - y - way))
			.toBeLessThanOrEqual(1);
		await finger.end();
		await expectSteps(page, [2, 3, 1, 4]);
		expect(await saved(page, demo)).toEqual([2, 3, 1, 4]);
	});

	test('a finger moves an open question, and the input keeps its focus', async ({
		page,
		start,
		browserName
	}) => {
		await open(page, await start(withQuestions(4)), { path: EDIT });
		await line(page, 'step 3').tap();
		await question(page).tap();
		await question(page).fill('Is step 3 done now?');
		const { x, y } = await middleOf(page, 3);
		const way = (await placeOf(page, 1)).middle - 4 - y;
		const finger = await fingerOn(page, browserName, x, y);
		for (const part of [0.1, 0.4, 0.7, 1]) await finger.move(y + way * part);
		await finger.end();
		await expectSteps(page, [3, 1, 2, 4]);
		await expect(question(page)).toBeFocused();
		await page.keyboard.type('!');
		await expect(question(page)).toHaveValue('Is step 3 done now?!');
	});

	test('a finger at the edge scrolls a long list, and the input with the focus stays where it is', async ({
		page,
		start,
		browserName
	}) => {
		const demo = await start(withQuestions(40));
		await open(page, demo, { path: EDIT });
		const title = page.getByRole('textbox', { name: 'Title' });
		await title.tap();
		await title.press('Home');
		await title.press('ArrowRight');
		await handle(page, 2).scrollIntoViewIfNeeded();
		const { x, y } = await middleOf(page, 2);
		const finger = await fingerOn(page, browserName, x, y);
		for (const to of [y + 20, 700, 834]) await finger.move(to);
		await expect.poll(async () => (await placeOf(page, 40)).middle).toBeLessThan(800);
		await finger.end();
		const order = [1, ...Array.from({ length: 38 }, (_, at) => at + 3), 2];
		await expectSteps(page, order);
		await expect(title).toBeFocused();
		expect(await title.evaluate((input: HTMLInputElement) => input.selectionStart)).toBe(1);
		expect(await saved(page, demo)).toEqual(order);
	});

	test('"Save" saves while the dropped question still slides away from it', async ({
		page,
		start,
		browserName
	}) => {
		const demo = await start(withQuestions(40));
		await open(page, demo, { path: EDIT });
		await page.getByRole('dialog').evaluate((form) => form.scrollTo({ top: form.scrollHeight }));
		await standsStill(page);
		const { x, y } = await middleOf(page, 37);
		const save = await button(page, 'Save').boundingBox();
		if (!save) throw new Error('the form has no Save');
		const to = save.y + save.height / 2;
		const finger = await fingerOn(page, browserName, x, y);
		for (const at of [y + 20, (y + to) / 2, to]) await finger.move(at);
		await expect.poll(async () => Math.abs((await middleOf(page, 37)).y - to)).toBeLessThan(2);
		await holdAnimations(page);
		await finger.end();
		const order = [...Array.from({ length: 36 }, (_, at) => at + 1), 38, 39, 40, 37];
		await expectSteps(page, order);
		expect(await saved(page, demo)).toEqual(order);
	});

	for (const by of ['a tap', 'Enter'])
		test(`"Save" right after a drag by a finger saves with ${by}, also when the page is slow`, async ({
			page,
			start,
			browserName
		}) => {
			const demo = await start(withQuestions(4));
			await open(page, demo, { path: EDIT });
			const { x, y } = await middleOf(page, 1);
			const to = (await placeOf(page, 3)).middle + 4;
			const finger = await fingerOn(page, browserName, x, y);
			await holdShortTimers(page);
			const swing = [y + 20, (y + to) / 2, to].map((at) => finger.move(at));
			await Promise.all([...swing, finger.end()]);
			await expectSteps(page, [2, 3, 1, 4]);
			if (by === 'a tap') await button(page, 'Save').tap();
			else await button(page, 'Save').press('Enter');
			await expect(button(page, 'Add question')).toHaveCount(0);
			expect(await storedOrder(demo)).toEqual([2, 3, 1, 4]);
		});

	test('a lifted question has steps for a thumb, and two taps sort', async ({ page, start }) => {
		await open(page, await start(withQuestions(4)), { path: EDIT });
		await handle(page, 3).tap();
		for (const name of ['Up', 'Down', 'Put back', 'Place here'])
			await expect(button(page, name)).toBeVisible();
		await button(page, 'Up').tap();
		await expect(status(page)).toHaveText('Is step 3 done? will go to number 2 of 4.');
		await button(page, 'Place here').tap();
		await expectSteps(page, [1, 3, 2, 4]);
		await expect(button(page, 'Up')).toHaveCount(0);
		await handle(page, 1).tap();
		await button(page, 'Down').tap();
		await button(page, 'Put back').tap();
		await expectSteps(page, [1, 3, 2, 4]);
		await handle(page, 1).tap();
		await handle(page, 4).tap();
		await expectSteps(page, [3, 2, 4, 1]);
	});
});

test('the code of the sorted list comes with the first form that has parts', async ({
	page,
	few
}) => {
	const loaded = new Set<string>();
	page.on('request', (request) => {
		const { pathname } = new URL(request.url());
		if (pathname.endsWith('.js')) loaded.add(pathname);
	});
	const hasList = async () => {
		const codes = await Promise.all([...loaded].map((file) => readFile(join(DIST, file), 'utf8')));
		return codes.some((code) => code.includes('sortable-list-item'));
	};
	const [{ code }] = three.bookings as [(typeof three.bookings)[number]];
	const { settled } = await open(page, few);
	await page.getByRole('link', { name: code }).click();
	await expect(page.getByRole('heading', { level: 1, name: code })).toBeVisible();
	await settled();
	expect(await hasList()).toBe(false);
	await open(page, few, { path: EDIT });
	await expect(button(page, 'Add question')).toBeVisible();
	expect(await hasList()).toBe(true);
});

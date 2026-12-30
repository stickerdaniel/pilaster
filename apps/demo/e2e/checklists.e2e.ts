import { expect, type Locator, type Page } from '@playwright/test';
import { drawn, holdTasks, open, tabTo, test } from './demo.ts';
import { button, EDIT, line, lines, question, withQuestions } from './questions.ts';

const said = (page: Page, text: string) =>
	expect(page.getByRole('status').filter({ hasText: text })).toHaveCount(1);

const fits = async (page: Page) => {
	const [content, room] = await page.evaluate(() => {
		const { scrollWidth, clientWidth } = document.documentElement;
		return [scrollWidth, clientWidth] as const;
	});
	expect(content).toBeLessThanOrEqual(room);
};

const pick = async (page: Page, menu: string, item: string) => {
	await tabTo(button(page, menu));
	await page.keyboard.press('Enter');
	await expect(page.getByRole('menuitem').first()).toBeFocused();
	await page.keyboard.type(item);
	await page.keyboard.press('Enter');
};

for (const width of [1440, 390])
	test(`the keyboard alone changes a list of questions at ${width} px`, async ({ page, start }) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(withQuestions(4)), { path: EDIT });
		await tabTo(line(page, 'step 1'));
		await page.keyboard.press('Enter');
		await expect(line(page, 'step 1')).toHaveAttribute('aria-expanded', 'true');
		await expect(line(page, 'step 1')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(question(page)).toHaveCount(0);

		await pick(page, 'Actions for question 1', 'Move down');
		await expect(button(page, 'Actions for question 2')).toBeFocused();
		await expect(lines(page).nth(1)).toContainText('step 1');
		await said(page, 'Is step 1 done? is now number 2 of 4.');

		await pick(page, 'Actions for question 2', 'Duplicate');
		await expect(question(page)).toBeFocused();
		await expect(question(page)).toHaveValue('Is step 1 done?');
		await said(page, 'Is step 1 done? copied as number 3.');
		await page.keyboard.press('ControlOrMeta+A');
		await page.keyboard.type('Is step 5 done?');
		await tabTo(button(page, 'Remove question 3'));
		await page.keyboard.press('Enter');
		await expect(button(page, 'Restore Is step 5 done?')).toBeFocused();
		await said(page, 'Is step 5 done? removed.');
		await page.keyboard.press('Enter');
		await expect(line(page, 'step 5')).toBeFocused();
		await said(page, 'Is step 5 done? restored as number 3.');

		await tabTo(button(page, 'Add question'));
		await page.keyboard.press('Enter');
		await expect(question(page)).toBeFocused();
		await said(page, 'Question 6 added.');
		await page.keyboard.type('Is step 6 done?');
		await fits(page);
		await tabTo(page.getByRole('combobox', { name: 'Kind' }));
		await page.keyboard.press('Enter');
		await expect(page.getByRole('option', { name: 'Number' })).toBeVisible();
		await page.keyboard.type('Number');
		await page.keyboard.press('Enter');
		await tabTo(button(page, 'Save'));
		await page.keyboard.press('Enter');
		await expect(button(page, 'Add question')).toHaveCount(0);
		await expect(page.getByRole('region', { name: 'Questions' }).getByRole('row')).toHaveText([
			/^Question/,
			/^Is step 2 done/,
			/^Is step 1 done/,
			/^Is step 5 done/,
			/^Is step 3 done/,
			/^Is step 4 done/,
			/^Is step 6 done\?Number/
		]);
	});

test('a person who goes on before a question has closed keeps the focus', async ({
	page,
	start
}) => {
	const tasks = await holdTasks(page);
	await open(page, await start(withQuestions(4)), { path: EDIT });
	await tabTo(line(page, 'step 1'));
	await tasks.fromNow();
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Shift+Tab');
	const handle = button(page, 'Move question 1');
	await expect(handle).toBeFocused();
	await tasks.release();
	await expect(question(page)).toHaveCount(0);
	await drawn(page);
	await expect(handle).toBeFocused();
});

const isSeen = (at: Locator) =>
	at.evaluate((element) => {
		const { x, y, width, height } = element.getBoundingClientRect();
		return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
	});

for (const [way, from] of [
	['up', 40],
	['down', 1]
] as const)
	test(`a question that moves far ${way} keeps the focus and stays in sight`, async ({
		page,
		start
	}) => {
		await open(page, await start(withQuestions(40)), { path: EDIT });
		await line(page, `step ${from} done`).click();
		await expect(line(page, `step ${from} done`)).toBeFocused();
		await button(page, `Move question ${from} ${way}`).focus();
		for (let step = 1; step < 40; step++) {
			await page.keyboard.press('Enter');
			const number = way === 'up' ? from - step : from + step;
			await expect(button(page, `Move question ${number} ${way}`)).toBeFocused();
			await expect.poll(() => isSeen(button(page, `Close question ${number}`))).toBe(true);
		}
		await expect(lines(page).nth(way === 'up' ? 0 : 39)).toContainText(`step ${from} done`);
		await expect(question(page)).toHaveValue(`Is step ${from} done?`);
	});

test('a question stays in sight for a person who moves it on while it glides', async ({
	page,
	start
}) => {
	await page.addInitScript(() => {
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (this: Element, frames, options) {
			return animate.call(this, frames, Object.assign({}, options, { duration: 60_000 }));
		};
	});
	await open(page, await start(withQuestions(40)), { path: EDIT });
	await line(page, 'step 1 done').click();
	await expect(line(page, 'step 1 done')).toBeFocused();
	await button(page, 'Move question 1 down').focus();
	for (let number = 2; number <= 24; number++) {
		await page.keyboard.press('Enter');
		await expect(button(page, `Move question ${number} down`)).toBeFocused();
	}
	await page.evaluate(() => document.getAnimations().forEach((glide) => glide.finish()));
	await expect.poll(() => isSeen(button(page, 'Close question 24'))).toBe(true);
});

test('the page goes to the question that is refused, in a list of 25', async ({ page, start }) => {
	await open(page, await start(withQuestions(25)), { path: EDIT });
	await line(page, 'step 24').click();
	await question(page).fill('Is step 2 done?');
	await button(page, 'Close question 24').click();
	await page.getByRole('textbox', { name: 'Title' }).click();
	await page.getByRole('textbox', { name: 'Title' }).fill('Handover');
	await page.keyboard.press('Enter');
	await expect(question(page)).toBeFocused();
	await expect(question(page)).toBeInViewport({ ratio: 1 });
	await expect(question(page)).toHaveAccessibleDescription(/^Another question asks this already\./);
	await expect(lines(page).nth(23)).toContainText('1 problem');

	await button(page, 'Close question 24').click();
	await page.getByRole('textbox', { name: 'Title' }).focus();
	await button(page, 'question 24').click();
	await expect(question(page)).toBeFocused();
	await expect(question(page)).toBeInViewport({ ratio: 1 });
});

test('a full list of 200 questions opens and says why it takes no more', async ({
	page,
	start
}) => {
	await open(page, await start(withQuestions(200)), { path: EDIT });
	const add = button(page, 'Add question');
	await expect(lines(page)).toHaveCount(200);
	await expect(add).toBeDisabled();
	await expect(add).toHaveAccessibleDescription('This list holds at most 200 questions.');
	await button(page, 'Actions for question 200').click();
	await page.getByRole('menuitem', { name: 'Remove' }).click();
	await expect(add).toBeEnabled();
});

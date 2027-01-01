import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { dayOf } from '../src/day.ts';
import { generateFixtures } from '../src/fixtures.ts';
import { drawn, holdTasks, holdTasksFromLink, open, tabTo, test } from './demo.ts';

const HOUR = 3_600_000;
const now = Math.floor(Date.now() / HOUR) * HOUR;
const { set: whole } = Effect.runSync(generateFixtures(now, 1000));
const isOverdueAfterMidnight = ({ due }: { readonly due: string | null }) => due === dayOf(now);
const set = {
	...whole,
	repairs: whole.repairs.filter((repair) => !isOverdueAfterMidnight(repair))
};
const menu = (page: Page) => page.getByRole('navigation', { name: 'Menu' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const titles = (page: Page) => page.locator('tbody td a[href^="/repairs/"]');
const across = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('a formatted text in a column of a lens has no marks from the first look', async ({
	page,
	start
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('admin/1/columns.Overdue', JSON.stringify({ description: true }));
		new MutationObserver(() => {
			if (document.querySelector('table')?.textContent.includes('## '))
				Object.assign(window, { sawMarks: true });
		}).observe(document, { childList: true, characterData: true, subtree: true });
	});
	const { settled } = await open(page, await start(set), { path: '/overdue' });
	await expect(
		page.locator('tbody').getByText('Before the technician comes').first()
	).toBeVisible();
	await settled();
	expect(await page.evaluate(() => Reflect.get(window, 'sawMarks'))).toBe(undefined);
});

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
]) {
	const isPhone = viewport.width === 390;

	test(`the keyboard opens a lens from the menu, and its page fits at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(viewport);
		await open(page, await start(set), { path: '/repairs' });
		await expect(titles(page)).toHaveCount(25);
		if (isPhone) {
			await tabTo(page.getByRole('button', { name: 'Open sidebar' }));
			await page.keyboard.press('Enter');
		}
		const lenses = menu(page).getByRole('list', { name: 'Lenses of Repairs' });
		const lens = lenses.getByRole('link', { name: 'Overdue' });
		const parent = menu(page).getByRole('link', { name: 'Repairs' });
		const indent = await lenses.evaluate(
			(list) =>
				list.getBoundingClientRect().x - (list.parentElement?.getBoundingClientRect().x ?? 0)
		);
		expect(indent).toBeGreaterThan(0);
		await tabTo(lens);
		await page.keyboard.press('Enter');
		await expect(heading(page)).toHaveText('Overdue');
		await expect(page).toHaveURL(/\/overdue$/);
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(titles(page)).toHaveCount(9);
		if (!isPhone) {
			await expect(lens).toHaveAttribute('aria-current', 'page');
			await expect(parent).not.toHaveAttribute('aria-current', 'page');
		}
		expect(await across(page)).toBe(0);
	});

	test(`Back from a record shows the lens at the same place at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ ...viewport, height: 420 });
		await open(page, await start(set), { path: '/overdue?internal=false' });
		await expect(titles(page).first()).toBeVisible();
		const last = titles(page).last();
		await last.scrollIntoViewIfNeeded();
		const place = () => last.evaluate((node) => Math.round(node.getBoundingClientRect().y));
		const [before, name] = [await place(), (await last.textContent()) ?? ''];
		await last.click();
		await expect(heading(page)).toHaveText(name);
		await page.goBack();
		await expect(page).toHaveURL(/\/overdue\?internal=false$/);
		await expect(last).toHaveText(name);
		await expect.poll(place).toBe(before);
	});

	test(`Back at the moment a record appears shows the lens at the same place at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ ...viewport, height: 420 });
		const tasks = await holdTasks(page, undefined, { framesRun: true });
		await open(page, await start(set), { path: '/overdue?internal=false' });
		await expect(titles(page).first()).toBeVisible();
		const last = titles(page).last();
		const name = (await last.textContent()) ?? '';
		await last.click();
		await expect(heading(page)).toHaveText(name);
		await expect(heading(page)).toBeFocused();
		await page.goBack();
		await expect(heading(page)).toHaveText('Overdue');
		await expect(heading(page)).toBeFocused();
		await last.scrollIntoViewIfNeeded();
		const place = () => last.evaluate((node) => Math.round(node.getBoundingClientRect().y));
		const before = await place();
		await holdTasksFromLink(page);
		await last.dispatchEvent('click');
		await expect(heading(page)).toHaveText(name);
		await drawn(page);
		await page.goBack();
		await expect(heading(page)).toHaveText('Overdue');
		await tasks.release();
		await expect.poll(place).toBe(before);
	});
}

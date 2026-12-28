import { expect } from '@playwright/test';
import { openBoard, test } from './demo.ts';

test('the keyboard stays at an action that a person ends', async ({ page }) => {
	await openBoard(page, '/', 'e2e/runs.html');
	for (const [name, title, answer] of [
		['Stop: Plan 1,204 repairs', 'Plan 1,204 repairs', 'You stopped it. 609 done, 592 left.'],
		['Cancel: Archive 38 repairs', 'Archive 38 repairs', 'You canceled it. Nothing has changed.']
	] as const) {
		const row = page.getByRole('listitem').filter({ hasText: title });
		await page.getByRole('button', { name }).focus();
		await page.keyboard.press('Enter');
		await expect(row.getByText(answer.split('. ')[0] ?? '')).toBeVisible();
		await expect(page.getByRole('heading', { name: title })).toBeFocused();
	}
});

test('a phone shows every action within its width, with buttons for a finger', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await openBoard(page, '/', 'e2e/runs.html');
	await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(2);
	const buttons = page.getByRole('main').getByRole('button');
	const heights = await buttons.evaluateAll((all) =>
		all.map((button) => button.getBoundingClientRect().height)
	);
	expect(heights.length).toBeGreaterThan(5);
	expect(Math.min(...heights)).toBeGreaterThanOrEqual(40);
	expect(
		await page.evaluate(
			() =>
				[...document.querySelectorAll('html, [data-slot=run]')].filter(
					(node) => node.scrollWidth > node.clientWidth
				).length
		)
	).toBe(0);
});

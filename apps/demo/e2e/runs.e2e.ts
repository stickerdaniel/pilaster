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

test('a text is read when its row comes into view, and "Try again" keeps the keyboard in the row', async ({
	page
}) => {
	await openBoard(page, '/', 'e2e/runs.html');
	const unread = page.locator('[data-slot=run] [data-slot=skeleton]');
	await expect(
		page.getByText('You may no longer use "Write parts report".').first()
	).toBeAttached();
	await page.waitForTimeout(500);
	await expect(unread).toHaveCount(3);
	await unread.first().scrollIntoViewIfNeeded();
	await expect(page.getByText('12 invoices sent.')).toBeVisible();
	await unread.last().scrollIntoViewIfNeeded();
	const again = page.getByRole('button', { name: 'Try again' });
	await expect(again).toBeVisible({ timeout: 20_000 });
	const row = page.getByRole('listitem').filter({ has: again });
	const place = await row.evaluate((node) =>
		[...(node.parentElement?.children ?? [])].indexOf(node)
	);
	await again.press('Enter');
	await expect(again).toHaveCount(0);
	await expect(page.locator('[data-slot=run]').nth(place).getByRole('heading')).toBeFocused();
});

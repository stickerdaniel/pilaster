import { expect, type Page } from '@playwright/test';
import { firstFocus, open, set, tabTo, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [target] = set.repairs as [(typeof set.repairs)[number]];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const width of [1440, 390])
	test(`the keyboard alone chooses parts and reads them by name at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: `/repairs/${target.id}/edit` });
		await firstFocus(page);
		const parts = page.getByRole('combobox', { name: 'Parts' });
		const box = page.getByRole('toolbar', { name: 'Parts' });
		const chosen = box.locator('[data-slot=combobox-chip]');
		await tabTo(parts);
		await expect(chosen).toHaveText(['Hinge', 'Wood screws']);
		await page.keyboard.type('fus');
		await expect(page.getByRole('option')).toHaveText(['Fuse', 'New part “fus”']);
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(chosen).toHaveText(['Fuse', 'Hinge', 'Wood screws']);
		await expect(parts).toBeFocused();
		await page.keyboard.press('Backspace');
		await expect(chosen).toHaveText(['Fuse', 'Hinge']);
		await page.keyboard.press('ArrowDown');
		const list = page.getByRole('listbox');
		await expect(list).toBeInViewport({ ratio: 1 });
		await page.keyboard.press('Escape');
		await expect(list).toHaveCount(0);
		await tabTo(button(page, 'Save'));
		await page.keyboard.press('Enter');
		await expect(page.getByRole('dialog')).toHaveCount(0);

		await expect(page.getByText('Parts: Fuse added, Wood screws removed')).toBeVisible();
		const links = page.getByRole('definition').getByRole('link');
		await expect(links.filter({ hasText: /^(Fuse|Hinge)$/ })).toHaveText(['Fuse', 'Hinge']);
		const wide = await page.evaluate(() => document.documentElement.scrollWidth);
		expect(wide).toBeLessThanOrEqual(width);
		await tabTo(links.filter({ hasText: 'Hinge' }));
		await expect(page.locator('[data-slot=preview-card-content]')).toContainText('Hinge');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hinge');
		await expect(page.getByRole('link', { name: target.title }).first()).toBeVisible();
	});

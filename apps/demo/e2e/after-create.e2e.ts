import { expect, type Page } from '@playwright/test';
import { open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const message = (page: Page) => page.locator('[data-slot=toast]');

const watchTitles = (page: Page) =>
	page.evaluate(() => {
		const seen: string[] = [];
		Object.assign(window, { seen });
		const look = () => {
			const shown = [...document.querySelectorAll('h1')].filter((title) =>
				title.checkVisibility({ visibilityProperty: true })
			);
			const names = shown.map(({ textContent }) => textContent).join(' over ');
			if (seen.at(-1) !== names) seen.push(names);
			requestAnimationFrame(look);
		};
		look();
	});
const seenTitles = (page: Page) => page.evaluate(() => Reflect.get(window, 'seen') as string[]);

for (const width of [1440, 390]) {
	test(`a new room takes the place of its form at ${width} px, and the list never shows between`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: '/rooms' });
		await button(page, 'New room').click();
		await page.getByLabel('Name').fill('Attic');
		await page.locator('form').getByLabel('Capacity').fill('4');
		await watchTitles(page);
		await page.keyboard.press('ControlOrMeta+s');
		await expect(message(page)).toHaveText('Attic created');
		await expect(page.getByRole('heading', { level: 1, name: 'New room' })).toHaveCount(0);
		await expect(heading(page)).toHaveText('Attic');
		await expect(page).toHaveURL(/\/rooms\/[^/?]+$/);
		expect((await seenTitles(page)).join()).not.toContain('Rooms');
		await page.goBack();
		await expect(heading(page)).toHaveText('Rooms');
	});

	for (const shape of ['dialog', 'panel'] as const)
		test(`after a ${shape} at ${width} px, the list stays and "Open" leads to the new repair`, async ({
			page,
			start
		}) => {
			await page.setViewportSize({ width, height: 900 });
			await open(page, await start(few), { path: '/repairs', shape });
			await button(page, 'New repair').click();
			const form = page.getByRole('dialog', { name: 'New repair' });
			await form.getByLabel('Title').fill('Blinds torn');
			await form.getByRole('combobox', { name: 'Room' }).click();
			await page.getByRole('option', { name: 'Amber Lab' }).click();
			await page.keyboard.press('ControlOrMeta+s');
			await expect(message(page)).toContainText('Blinds torn created');
			await expect(button(page, 'Open')).toBeInViewport({ ratio: 1 });
			await expect(form).toHaveCount(0);
			await expect(heading(page)).toHaveText('Repairs');
			await button(page, 'Open').click();
			await expect(heading(page)).toHaveText('Blinds torn');
			await expect(message(page)).toHaveCount(0);
		});
}

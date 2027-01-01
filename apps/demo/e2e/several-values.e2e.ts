import { expect, type Page } from '@playwright/test';
import { firstFocus, open, set, tabTo, test, write } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8), quotes: [] };

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const inLine = (page: Page, row: number, name: 'Key' | 'Value') =>
	page.getByRole('group', { name: `Line ${row}` }).getByRole('textbox', { name });

const openFound = async (page: Page, name: string) => {
	await page.getByRole('searchbox', { name: 'Search active locations' }).fill(name);
	await page.getByRole('main').getByRole('link', { name }).click();
};

const fits = async (page: Page) => {
	const [content, room] = await page.evaluate(() => {
		const { scrollWidth, clientWidth } = document.documentElement;
		return [scrollWidth, clientWidth] as const;
	});
	expect(content).toBeLessThanOrEqual(room);
};

for (const width of [1440, 390])
	test(`the keyboard alone fills an address and a list of keys at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: '/locations/new' });
		await write(page.getByRole('textbox', { name: 'Name' }), 'Quiet corner');
		const address = page.getByRole('group', { name: 'Delivery address' });
		await tabTo(address.getByRole('textbox', { name: 'Street and number' }));
		await page.keyboard.type('Hafenstraße 12');
		await page.keyboard.press('Tab');
		await page.keyboard.press('Tab');
		await page.keyboard.type('Hamburg');
		await page.keyboard.press('Tab');
		await page.keyboard.type('20457');
		await page.keyboard.press('Tab');
		const country = address.getByRole('combobox', { name: 'Country' });
		await expect(country).toBeFocused();
		await page.keyboard.type('Germany');
		await expect(country).toHaveValue('DE');

		const add = button(page, 'Add a line to details');
		await tabTo(add);
		await page.keyboard.press('Enter');
		await expect(inLine(page, 1, 'Key')).toBeFocused();
		await page.keyboard.type('Wi-Fi');
		await page.keyboard.press('Tab');
		await page.keyboard.type('Guest');
		await tabTo(add);
		await page.keyboard.press('Enter');
		await expect(inLine(page, 2, 'Key')).toBeFocused();
		await page.keyboard.type('Wi-Fi');
		await page.keyboard.press('Tab');
		await page.keyboard.type('Staff');
		await fits(page);

		await tabTo(button(page, 'Create location'));
		await page.keyboard.press('Enter');
		await expect(inLine(page, 2, 'Key')).toBeFocused();
		await expect(inLine(page, 2, 'Key')).toHaveAccessibleDescription(
			'Line 1 has the key Wi-Fi already.'
		);
		await page.keyboard.press('ControlOrMeta+A');
		await page.keyboard.type('Lift');
		await tabTo(button(page, 'Remove Wi-Fi'));
		await page.keyboard.press('Enter');
		await expect(inLine(page, 1, 'Key')).toBeFocused();
		await expect(inLine(page, 1, 'Key')).toHaveValue('Lift');
		await tabTo(button(page, 'Remove Lift'));
		await page.keyboard.press('Enter');
		await expect(add).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(inLine(page, 1, 'Key')).toBeFocused();
		await page.keyboard.type('Wi-Fi');
		await page.keyboard.press('Tab');
		await page.keyboard.type('Guest');
		await tabTo(button(page, 'Create location'));
		await page.keyboard.press('Enter');
		await expect(address).toHaveCount(0);
		await openFound(page, 'Quiet corner');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quiet corner');
		await expect(page.locator('address')).toHaveText('Hafenstraße 12Hamburg 20457Germany');
		await expect(page.getByRole('term').filter({ hasText: 'Wi-Fi' })).toBeVisible();
		await fits(page);
	});

test('a person on a German page is asked for the postal code before the city', async ({
	page,
	start
}) => {
	await page.addInitScript(() => {
		new MutationObserver(() => {
			const page = document.documentElement;
			if (page && page.lang !== 'de') page.lang = 'de';
		}).observe(document, { childList: true, subtree: true, attributeFilter: ['lang'] });
	});
	await open(page, await start(few), { path: '/locations/2/edit' });
	await firstFocus(page);
	const lines = page.getByRole('group', { name: 'Delivery address' }).locator('input, select');
	await expect
		.poll(() => lines.evaluateAll((all) => all.map((line) => line.getAttribute('autocomplete'))))
		.toEqual(
			['address-line1', 'address-line2', 'postal-code', 'address-level2', 'country'].map(
				(name) => `section-address ${name}`
			)
		);
	await expect(lines.last().getByRole('option', { name: 'Deutschland' })).toHaveCount(1);
});

test('a line that the browser fills by itself reaches the form', async ({ page, start }) => {
	await open(page, await start(few), { path: '/locations/new' });
	await firstFocus(page);
	const address = page.getByRole('group', { name: 'Delivery address' });
	const filled = { 'Street and number': 'Pier 4', City: 'Leeds', Country: 'GB' };
	for (const [name, value] of Object.entries(filled))
		await address.getByLabel(name).evaluate((line, value) => {
			if (!(line instanceof HTMLInputElement || line instanceof HTMLSelectElement)) return;
			line.value = value;
			for (const type of ['input', 'change'])
				line.dispatchEvent(new Event(type, { bubbles: true }));
		}, value);
	await page.getByRole('textbox', { name: 'Name' }).fill('Leeds corner');
	await button(page, 'Create location').click();
	await expect(address).toHaveCount(0);
	await openFound(page, 'Leeds corner');
	await expect(page.locator('address')).toHaveText('Pier 4LeedsUnited Kingdom');
});

test('a form that opens before its inputs have loaded shows the entries and takes a line then', async ({
	page,
	start
}) => {
	const gate = Promise.withResolvers<void>();
	const demo = await start(few);
	await page.route(`${demo.url}/assets/late-inputs*.js`, async (route) => {
		await gate.promise;
		return route.continue();
	});
	await open(page, demo, { path: '/locations/1/edit' });
	const early = page.getByRole('textbox', { name: 'Details' });
	await expect(early).toHaveValue(/Wi-Fi: Northwharf Guest/);
	await expect(early).not.toBeEditable();
	gate.resolve();
	await expect(inLine(page, 1, 'Value')).toHaveValue('Northwharf Guest');
	await button(page, 'Add a line to details').click();
	await expect(inLine(page, 4, 'Key')).toBeFocused();
});

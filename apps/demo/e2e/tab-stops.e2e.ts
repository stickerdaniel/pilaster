import { expect, type Page } from '@playwright/test';
import { open, set, tabTo, test, visit } from './demo.ts';

const VALVE = set.parts.find(({ name }) => name === 'Radiator valve')?.id ?? '';
const PAGES = ['/bookings', `/parts/${VALVE}`, '/overview', '/bookings/calendar', '/house-rules'];
const MOST = 200;

const stopNow = (page: Page) =>
	page.evaluate(() => {
		const seen: Set<Element> = ((window as { seen?: Set<Element> }).seen ??= new Set());
		const { activeElement: at, body } = document;
		if (!at || at === body) return { place: 'outside', tag: '' } as const;
		if (seen.has(at)) return { place: 'again', tag: '' } as const;
		seen.add(at);
		const isText = at.matches('[data-slot=clipped-text]');
		const tag = (at.cloneNode() as Element).outerHTML;
		return { place: isText ? 'text' : 'new', tag } as const;
	});

const walk = async (page: Page) => {
	let stops = 0;
	for (let press = 0; press < MOST; press += 1) {
		await page.keyboard.press('Tab');
		const { place, tag } = await stopNow(page);
		if (place === 'again') return stops;
		if (place === 'outside') continue;
		stops += 1;
		if (place === 'new')
			await expect(page.locator(':focus'), tag).toHaveAccessibleName(/\S/, { timeout: 5000 });
	}
	throw new Error(`The Tab key has not come round after ${MOST} presses`);
};

for (const width of [1440, 390])
	for (const path of PAGES)
		test(`each stop of the Tab key on ${path} has a name at ${width} px`, async ({
			page,
			full
		}) => {
			await page.setViewportSize({ width, height: 600 });
			const { settled } = await open(page, full, { path });
			await settled(/./);
			expect(await walk(page)).toBeGreaterThan(1);
		});

test('a person scrolls a page of text with the keyboard alone', async ({ page, full }) => {
	await page.setViewportSize({ width: 1440, height: 300 });
	await open(page, full, { path: '/overview' });
	await page
		.getByRole('navigation', { name: 'Menu' })
		.getByRole('link', { name: 'House rules' })
		.click();
	const rules = page.getByRole('region', { name: 'House rules', exact: true });
	await tabTo(rules);
	await page.keyboard.press('End');
	await expect(page.getByText('The last person checks the front door')).toBeInViewport();
});

for (const [name, path, box] of [
	['the list of bookings', '/bookings', '[data-slot=table-container]'],
	['the dashboard', '/overview', '[data-slot=content]'],
	['the menu', '/overview', 'nav[aria-label=Menu]']
] as const)
	test(`a person scrolls ${name} from a link, and Tab passes over the box`, async ({
		page,
		full
	}) => {
		await page.setViewportSize({ width: 1440, height: 400 });
		const { settled } = await open(page, full, { path });
		await settled(/./);
		const scrolled = page.locator(box).first();
		const first = scrolled.locator('a[href], button').filter({ visible: true }).first();
		await tabTo(first);
		await page.keyboard.press('Shift+Tab');
		await expect(scrolled).not.toBeFocused();
		await page.keyboard.press('Tab');
		await expect(first).toBeFocused();
		await tabTo(scrolled.getByRole('link').first());
		await page.keyboard.press('End');
		await expect
			.poll(() =>
				scrolled.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)
			)
			.toBeLessThan(2);
	});

test('a person who clicks beside the text and presses a key sees no frame', async ({
	page,
	full
}) => {
	await page.setViewportSize({ width: 1440, height: 600 });
	const { settled } = await open(page, full, { path: '/overview' });
	await settled(/./);
	const content = page.locator('[data-slot=content]');
	const frame = () =>
		content.evaluate((node) => {
			const { boxShadow, outlineStyle } = getComputedStyle(node);
			return { boxShadow, outlineStyle };
		});
	const before = await frame();
	await content.click({ position: { x: 5, y: 5 } });
	await page.keyboard.press('ArrowDown');
	await expect.poll(() => content.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
	expect(await frame()).toEqual(before);
});

test('the keys of a page work after a click beside the text', async ({ page, full }) => {
	await open(page, full, { path: '/bookings' });
	const clickBeside = async () => {
		await page.locator('[data-slot=content]').click({ position: { x: 5, y: 5 } });
		await expect(page.locator('[data-slot=content]')).toBeFocused();
	};
	const search = page.getByRole('searchbox', { name: 'Search bookings' });
	await expect(page.getByRole('link', { name: 'BK-1', exact: true })).toBeVisible();

	await clickBeside();
	await page.keyboard.press('?');
	const keys = page.getByRole('dialog', { name: 'Keys' });
	await expect(keys).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(keys).toHaveCount(0);

	await clickBeside();
	await page.keyboard.press('/');
	await expect(search).toBeFocused();

	await clickBeside();
	await page.keyboard.press('ControlOrMeta+k');
	const everything = page.getByRole('dialog', { name: 'Search' });
	await expect(everything).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(everything).toHaveCount(0);

	await clickBeside();
	await page.keyboard.press('f');
	const filter = page.getByRole('combobox', { name: 'Find a filter' });
	await expect(filter).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(filter).toHaveCount(0);

	await clickBeside();
	await page.keyboard.press('c');
	await expect(page.getByRole('dialog', { name: 'New booking' })).toBeVisible();

	await visit(page, '/bookings/calendar?view=week');
	await expect(page.getByRole('region', { name: /^Calendar, / })).toBeVisible();
	await clickBeside();
	await page.keyboard.press('d');
	await expect(page).toHaveURL(/view=day/);
});

test('Tab passes over a table that stood behind a form', async ({ page, full }) => {
	await page.setViewportSize({ width: 390, height: 600 });
	const { settled } = await open(page, full, { path: `/rooms/${set.rooms[0]?.id}/edit` });
	await settled(/./);
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	const table = page.locator('[data-slot=table-container]').first();
	const first = table.locator('a[href], button').filter({ visible: true }).first();
	await tabTo(first);
	await page.keyboard.press('Shift+Tab');
	await expect(table).not.toBeFocused();
	await page.keyboard.press('Tab');
	await expect(first).toBeFocused();
});

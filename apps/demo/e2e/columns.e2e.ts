import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { open, tabTo, test, visit } from './demo.ts';

const VIEWPORTS = [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
];

const RECEPTION = '10';
const HELD = 'Bookings held, last 7 days';

const button = (page: Page) => page.getByRole('button', { name: 'Columns', exact: true });
const popup = (page: Page) => page.getByRole('dialog', { name: 'Columns' });
const box = (page: Page, name: string) => popup(page).getByRole('checkbox', { name, exact: true });
const head = (page: Page, name: string) => page.getByRole('columnheader', { name, exact: true });
const table = (page: Page) => page.locator('[data-slot=table-container]');

const keep = (page: Page, entries: Readonly<Record<string, object | number>>) =>
	page.addInitScript((entries) => {
		for (const [key, value] of Object.entries(entries))
			localStorage.setItem(`admin/${key}`, JSON.stringify(value));
	}, entries);

const boxesOf = (page: Page) =>
	page.getByRole('columnheader').evaluateAll((heads) =>
		Object.fromEntries(
			heads.map((node) => {
				const { width } = node.getBoundingClientRect();
				return [node.textContent, width];
			})
		)
	);

const expectWidths = async (page: Page, widths: Readonly<Record<string, number>>) => {
	const now = await boxesOf(page);
	for (const [title, width] of Object.entries(widths))
		expect(Math.abs((now[title] ?? 0) - width), title).toBeLessThanOrEqual(1);
};

const scrollsOf = (page: Page) =>
	table(page).evaluate((node) => node.scrollWidth - node.clientWidth);

for (const viewport of VIEWPORTS) {
	const at = `at ${viewport.width} px`;

	test(`the keyboard hides a column, and a reload keeps it hidden ${at}`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		await open(page, full, { path: '/repairs' });
		await expect(head(page, 'Room')).toBeVisible();
		await tabTo(button(page));
		await page.keyboard.press('Enter');
		await expect(popup(page).locator(':focus')).toHaveCount(1);
		await expect(button(page)).toHaveAttribute('aria-expanded', 'true');
		await expect(box(page, 'Title')).toHaveAccessibleDescription('Always shown');
		if (viewport.width >= 768) {
			const [above, below] = [await button(page).boundingBox(), await popup(page).boundingBox()];
			const right = (box: typeof above) => box && Math.round(box.x + box.width);
			expect(right(below)).toBe(right(above));
			expect(below && above && Math.round(below.y - above.y - above.height)).toBe(4);
		}
		await tabTo(box(page, 'Room'));
		await page.keyboard.press('Space');
		await expect(box(page, 'Room')).not.toBeChecked();
		await expect(head(page, 'Room')).toHaveCount(0);
		await expect(box(page, 'Room')).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(popup(page)).toHaveCount(0);
		await expect(button(page)).toBeFocused();
		await expect(button(page)).toHaveAttribute('aria-expanded', 'false');

		await page.reload();
		await expect(head(page, 'Due on')).toBeVisible();
		await expect(head(page, 'Room')).toHaveCount(0);
		await button(page).click();
		await popup(page).getByRole('button', { name: 'Reset' }).click();
		await expect(head(page, 'Room')).toBeVisible();
		await expect(box(page, 'Room')).toBeChecked();
	});

	test(`the first opening waits for its part, and a second press closes it ${at}`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(viewport);
		const gate = Promise.withResolvers<void>();
		await page.route(`${full.url}/assets/*.js`, async (route) => {
			const file = join(DIST, new URL(route.request().url()).pathname);
			if ((await readFile(file, 'utf8')).includes('Kept in this browser')) await gate.promise;
			return route.continue();
		});
		await open(page, full, { path: '/repairs' });
		await expect(head(page, 'Title')).toBeVisible();
		await button(page).click();
		await expect(button(page)).toHaveAttribute('aria-expanded', 'true');
		await expect(popup(page)).toHaveCount(0);
		gate.resolve();
		await expect(popup(page)).toBeVisible();
		await expect(popup(page).locator(':focus')).toHaveCount(1);
		if (viewport.width < 768) await popup(page).getByRole('button', { name: 'Close' }).click();
		else await button(page).click();
		await expect(popup(page)).toHaveCount(0);
		await expect(button(page)).toBeFocused();
		await button(page).click();
		await expect(popup(page)).toBeVisible();
		await page.mouse.click(20, 90);
		await expect(popup(page)).toHaveCount(0);
	});
}

test('a part that does not arrive says so, and the list stays', async ({ page, full }) => {
	await page.route(`${full.url}/assets/*.js`, async (route) => {
		const file = join(DIST, new URL(route.request().url()).pathname);
		const isPart = (await readFile(file, 'utf8')).includes('Kept in this browser');
		return isPart ? route.abort() : route.continue();
	});
	await open(page, full, { path: '/repairs' });
	await button(page).click();
	await expect(page.getByRole('alert')).toHaveText(
		'The columns did not arrive. Reload the page to try again.'
	);
	await expect(head(page, 'Title')).toBeVisible();
});

test('a second tab shows a choice with its next visit of the list', async ({
	page,
	context,
	full
}) => {
	await open(page, full, { path: '/repairs' });
	await expect(head(page, 'Room')).toBeVisible();
	const other = await context.newPage();
	await other.goto(`${full.url}/repairs`);
	await expect(head(other, 'Room')).toBeVisible();

	await button(page).click();
	await box(page, 'Room').click();
	await expect(head(page, 'Room')).toHaveCount(0);
	await button(other).click();
	await box(other, 'Tags').click();
	await expect(head(other, 'Tags')).toBeVisible();
	await expect(head(other, 'Room')).toBeVisible();
	await page.keyboard.press('Escape');
	await other.keyboard.press('Escape');

	for (const tab of [page, other]) {
		await tab.getByRole('link', { name: 'Bookings' }).click();
		await expect(tab.getByRole('heading', { level: 1 })).toHaveText('Bookings');
		await tab.getByRole('link', { name: 'Repairs' }).click();
		await expect(head(tab, 'Tags')).toBeVisible();
		await expect(head(tab, 'Room')).toHaveCount(0);
	}
});

for (const [person, path, width, hides, adds] of [
	['1', '/locations', 1440, 'Floor', 'Slug'],
	['1', '/repairs', 1920, 'Room', 'Tags'],
	['1', '/repairs', 1440, 'Room', 'Tags'],
	['1', '/repairs', 390, 'Room', 'Tags'],
	['1', '/rooms', 1920, 'Capacity', 'Slot length'],
	['1', '/rooms', 1440, 'Capacity', 'Slot length'],
	['1', '/rooms', 390, HELD, 'Slot length'],
	[RECEPTION, '/locations', 1440, 'Floor', 'Slug']
] as const)
	test(`columns that stay keep their width in ${path} at ${width} px for ${person}`, async ({
		page,
		full
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, full, { path, person });
		await expect(page.locator('tbody a').first()).toBeVisible();
		const before = await boxesOf(page);
		const scrolls = await scrollsOf(page);
		if (path === '/locations' || (path === '/rooms' && width === 1920)) expect(scrolls).toBe(0);
		const menu = page.getByRole('button', { name: /^Actions for/ }).first();
		const place = (await menu.count()) > 0 && scrolls === 0 ? await menu.boundingBox() : null;
		await button(page).click();
		await box(page, hides).click();
		await expect(head(page, hides)).toHaveCount(0);
		const hidden = before[hides] ?? 0;
		const stay = Object.fromEntries(
			Object.entries(before).filter(([title]) => title !== hides && title !== 'Actions')
		);
		expect(hidden).toBeGreaterThan(0);
		await expectWidths(page, stay);
		if (place) expect(await menu.boundingBox()).toEqual(place);
		await box(page, adds).click();
		await expect(head(page, adds)).toBeAttached();
		await expectWidths(page, stay);
		expect((await boxesOf(page))[adds]).toBeLessThanOrEqual(200);
		await box(page, hides).click();
		await expect(head(page, hides)).toBeAttached();
		await expectWidths(page, { ...stay, [hides]: hidden });
		await box(page, adds).click();
		await expect(head(page, adds)).toHaveCount(0);
		await expectWidths(page, before);
	});

for (const path of ['/parts', '/repairs'])
	test(`the menu of a row in ${path} is in sight at 1440 px`, async ({ page, few }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page, few, { path });
		const menu = page.getByRole('button', { name: /^Actions for / }).first();
		await expect(menu).toBeInViewport({ ratio: 1 });
		const numbers = page.getByRole('complementary', { name: 'Numbers' });
		await expect(numbers).toHaveCount(path === '/parts' ? 1 : 0);
		expect(await scrollsOf(page)).toBe(0);
	});

const EVERY = {
	'/rooms': [
		'craft locationId priceFactor title description equipment notes bookable shortestBooking slot',
		'notice pause opensAt closesAt needsConfirmation id'
	],
	'/repairs': [
		'description affects tags internal id revision archived archivedAt archivedBy createdAt changedAt'
	],
	'/locations': [
		'slug doorSign oldText id revision archived archivedAt archivedBy createdAt changedAt'
	],
	'/parts': ['madeIn shopPage id revision archived archivedAt archivedBy createdAt changedAt']
};

for (const viewport of VIEWPORTS)
	for (const [path, fields] of Object.entries(EVERY))
		test(`every field of ${path} is one line in its column at ${viewport.width} px`, async ({
			page,
			full
		}) => {
			const names = fields.join(' ').split(' ');
			const resource = path.charAt(1).toUpperCase() + path.slice(2);
			await page.setViewportSize(viewport);
			await keep(page, {
				[`1/columns.${resource}`]: Object.fromEntries(names.map((name) => [name, true]))
			});
			await open(page, full, { path });
			await expect(page.locator('tbody a').first()).toBeVisible();
			await expect(head(page, 'ID')).toBeAttached();
			const cells = await page.locator('tbody tr').evaluateAll((rows) =>
				rows.flatMap((row) => {
					const height = Math.round(row.getBoundingClientRect().height);
					return [...row.querySelectorAll('td')].flatMap((cell) => {
						const edge = cell.getBoundingClientRect().right;
						const isOut = [...cell.querySelectorAll('*')].some((node) => {
							const isClipped = node.closest('.truncate, .overflow-hidden, .sr-only') !== null;
							return !isClipped && node.getBoundingClientRect().right > edge + 1;
						});
						return isOut || height > 49 ? [`${height} ${cell.textContent}`] : [];
					});
				})
			);
			expect(cells).toEqual([]);
		});

test('a formatted text that a person added has no marks from the first look at the list', async ({
	page,
	full
}) => {
	await page.addInitScript(() => {
		new MutationObserver(() => {
			if (document.querySelector('table')?.textContent.includes('## '))
				Object.assign(window, { sawMarks: true });
		}).observe(document, { childList: true, characterData: true, subtree: true });
	});
	await keep(page, { '1/columns.Repairs': { description: true } });
	const { settled } = await open(page, full, { path: '/repairs' });
	await expect(
		page.locator('tbody').getByText('Before the technician comes').first()
	).toBeVisible();
	await settled();
	expect(await page.evaluate(() => Reflect.get(window, 'sawMarks'))).toBe(undefined);
});

test('the last page size opens the list, and a sent page opens the same rows', async ({
	page,
	context,
	full
}) => {
	await open(page, full, { path: '/bookings' });
	const links = (tab: Page) => tab.locator('tbody a');
	await expect(links(page)).toHaveCount(25);
	await page.getByRole('combobox', { name: 'Rows per page' }).click();
	await page.getByRole('option', { name: '50' }).click();
	await expect(links(page)).toHaveCount(50);
	await expect(page).toHaveURL(`${full.url}/bookings`);
	await page.reload();
	await expect(links(page)).toHaveCount(50);
	await page.getByRole('button', { name: 'Go to next page' }).click();
	await expect(page).toHaveURL(/page=2&page_size=50&/);
	const rows = await links(page).allTextContents();
	await page.evaluate(() => localStorage.setItem('admin/1/page-size.Bookings', '100'));
	const other = await context.newPage();
	await other.goto(page.url());
	await expect(links(other)).toHaveText(rows);
	await visit(other, '/bookings');
	await expect(links(other)).toHaveCount(100);
});

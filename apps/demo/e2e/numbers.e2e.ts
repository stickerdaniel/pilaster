import { expect, type Locator, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { generateFixtures } from '../src/fixtures.ts';
import { open, returnToTab, standsStill, tabTo, test } from './demo.ts';

const HOUR = 3_600_000;
const FILE = 'e2e/numbers.html';
const { set } = Effect.runSync(generateFixtures(Math.floor(Date.now() / HOUR) * HOUR, 1000));

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

const button = (page: Page) => page.getByRole('button', { name: 'Numbers', exact: true });
const column = (page: Page) => page.getByRole('complementary', { name: 'Numbers' });
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Numbers' });
const placeOf = async (target: Locator) => {
	const box = await target.boundingBox();
	if (!box) throw new Error('the element has no place');
	return box;
};

const countTallies = (page: Page) => {
	const asked: string[] = [];
	page.on('request', (request) => {
		if (/"tag":"\w+Tally"/.test(request.postData() ?? '')) asked.push(request.url());
	});
	return asked;
};

test('the column takes no row from the list, and the menu of a row is one scroll away', async ({
	page,
	start
}) => {
	await page.setViewportSize(DESKTOP);
	const { settled } = await open(page, await start(set), { file: FILE });
	await expect(column(page).getByRole('slider')).toBeVisible();
	await settled();
	const table = page.locator('[data-slot="table-container"]');
	const inSight = async () => {
		const { y, height } = await placeOf(table);
		const rows = await page.locator('tbody tr').all();
		const places = await Promise.all(rows.map(placeOf));
		return places.filter((row) => row.y + row.height <= y + height).length;
	};
	const [open_, beside] = [await placeOf(table), await placeOf(column(page))];
	const rows = await inSight();
	expect(rows).toBeGreaterThan(5);
	expect(beside.width).toBe(288);
	expect(beside.x - (open_.x + open_.width)).toBeCloseTo(25, 0);

	const menu = page.locator('tbody tr').first().getByRole('button').last();
	await table.evaluate((box) => box.scrollTo({ left: box.scrollWidth }));
	const place = await placeOf(menu);
	expect(place.x + place.width).toBeLessThanOrEqual(open_.x + open_.width);

	await button(page).click();
	await expect(column(page)).toHaveCount(0);
	await expect.poll(inSight).toBe(rows);
	await page.reload();
	await expect(page.locator('tbody tr')).toHaveCount(25);
	await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
	await expect(column(page)).toHaveCount(0);
});

for (const size of [DESKTOP, PHONE])
	test(`the rows stand before the cards, and no answer moves them at ${size.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(size);
		const { answer, settled } = await open(page, await start(set), {
			file: FILE,
			held: ['BookingTally']
		});
		await expect(page.locator('tbody [data-row-link]')).toHaveCount(25);
		if (size === PHONE) await button(page).click();
		const cards = (size === PHONE ? drawer(page) : column(page)).getByRole('listitem');
		await expect(cards).toHaveCount(2);
		if (size === PHONE)
			await expect
				.poll(async () => {
					const { y, height } = await placeOf(drawer(page));
					return Math.round(y + height);
				})
				.toBe(size.height);
		await standsStill(page);
		const places = () =>
			page.locator('thead th, tbody tr, [aria-busy], main h2').evaluateAll((parts) =>
				parts.map((part) => {
					const { x, y, width, height } = part.getBoundingClientRect();
					return [part.tagName, x, y, width, height];
				})
			);
		const heights = async () => (await cards.all()).map(placeOf);
		const [before, cardsBefore] = [await places(), await Promise.all(await heights())];
		answer();
		await expect(page.getByRole('slider')).toBeVisible();
		await settled();
		expect(await places()).toEqual(before);
		expect(await Promise.all(await heights())).toEqual(cardsBefore);
	});

test('a person reads the days of a trend with the keyboard and closes the drawer with Escape', async ({
	page,
	start
}) => {
	await page.setViewportSize(PHONE);
	const asked = countTallies(page);
	const { settled } = await open(page, await start(set), { file: FILE });
	await settled();
	expect(asked).toHaveLength(0);
	await tabTo(button(page));
	await page.keyboard.press('Enter');
	const chart = drawer(page).getByRole('slider');
	await expect(chart).toBeVisible();
	expect(asked).toHaveLength(2);
	await tabTo(chart);
	const last = await chart.getAttribute('aria-valuetext');
	await page.keyboard.press('ArrowLeft');
	await expect(chart).not.toHaveAttribute('aria-valuetext', last ?? '');
	await expect(
		drawer(page).getByText((await chart.getAttribute('aria-valuetext')) ?? '')
	).toBeInViewport();
	await page.keyboard.press('Escape');
	await expect(drawer(page)).toHaveCount(0);
	await expect(button(page)).toBeFocused();
	const rows = page.waitForRequest((request) =>
		/"tag":"BookingPage"/.test(request.postData() ?? '')
	);
	const before = asked.length;
	await returnToTab(page);
	await rows;
	await settled();
	expect(asked).toHaveLength(before);
});

test('a person taps a card on a phone and sees the rows that it counted', async ({
	page,
	start
}) => {
	await page.setViewportSize(PHONE);
	await open(page, await start(set), { file: FILE });
	await button(page).click();
	const card = drawer(page).getByRole('listitem').first();
	await expect(card.getByRole('slider')).toBeVisible();
	const [number = '-'] =
		(await card.textContent())?.match(/(?<=days)\d+(?=bookings?Previous)/) ?? [];
	await card.getByRole('link').click();
	await expect(drawer(page)).toHaveCount(0);
	await expect(page.getByText(`${number} bookings`, { exact: true })).toBeVisible();
	await expect(button(page)).toBeFocused();
});

for (const size of [DESKTOP, PHONE]) {
	test(`a press on Numbers counts as soon as the button is there at ${size.width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize(size);
		await page.addInitScript(() => {
			const watch = new MutationObserver(() => {
				const found = [...document.querySelectorAll('button')].find(
					({ textContent }) => textContent === 'Numbers'
				);
				if (!found) return;
				watch.disconnect();
				found.click();
			});
			watch.observe(document, { childList: true, subtree: true });
		});
		const { settled } = await open(page, await start(set), { file: FILE });
		await settled();
		await expect(drawer(page)).toHaveCount(size === PHONE ? 1 : 0);
		await page.setViewportSize(DESKTOP);
		await expect(button(page)).toHaveAttribute('aria-expanded', `${size === PHONE}`);
		await expect(column(page).getByRole('listitem')).toHaveCount(size === PHONE ? 2 : 0);
	});
}

test('a person at a wide page tabs from the button to the cards and their link brings the list to the number', async ({
	page,
	start
}) => {
	await page.setViewportSize(DESKTOP);
	const { settled } = await open(page, await start(set), { file: FILE });
	const link = column(page).getByRole('link', { name: /^Bookings ended/ });
	await expect(link).toBeVisible();
	await settled();
	await link.focus();
	await page.keyboard.press('Enter');
	await expect(link).toHaveCount(0);
	const count = await page
		.getByText(/^\d+ bookings$/)
		.first()
		.textContent();
	await expect(column(page).getByRole('listitem').first()).toContainText(
		count?.split(' ')[0] ?? '-'
	);
	await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('an answer for a card leaves the cell alone in which a person types', async ({
	page,
	start
}) => {
	await page.setViewportSize(DESKTOP);
	const { answer } = await open(page, await start(set), {
		file: FILE,
		path: '/repairs',
		held: ['RepairTally']
	});
	await expect(page.locator('tbody [data-row-link]').first()).toBeVisible();
	await expect(column(page).getByRole('listitem')).toHaveCount(1);
	await page.locator('tbody tr').first().locator('[data-cell="cost"]').focus();
	await page.keyboard.press('Enter');
	const field = page.locator('[data-cell-value] input');
	await expect(field).toBeFocused();
	await page.keyboard.type('140');
	const place = await placeOf(field);
	answer();
	await expect(column(page).getByRole('progressbar')).toBeVisible();
	await expect(field).toHaveValue('140');
	expect(await placeOf(field)).toEqual(place);
});

for (const [path, name] of [
	['/bookings', 'a list with cards'],
	['/rooms', 'a list without cards']
] as const)
	test(`the foot of ${name} names its total on a phone`, async ({ page, start }) => {
		await page.setViewportSize(PHONE);
		await open(page, await start(set), { file: FILE, path });
		const total = page.getByText(/^[\d,]+ (bookings|rooms)$/);
		const pages = page.getByText(/^Page 1 of \d+$/);
		await expect(pages).toBeVisible();
		await expect(total).toBeVisible();
		const [left, right] = [await placeOf(total), await placeOf(pages)];
		expect(Math.abs(left.y - right.y)).toBeLessThan(2);
		const next = await placeOf(page.getByRole('button', { name: 'Go to next page' }));
		expect(next.x + next.width).toBeLessThanOrEqual(PHONE.width);
	});

for (const size of [DESKTOP, PHONE])
	test(`the cards of a record follow its actions at ${size.width} px`, async ({ page, start }) => {
		await page.setViewportSize(size);
		const { settled } = await open(page, await start(set), {
			file: FILE,
			path: `/rooms/${set.rooms[0]?.id}`
		});
		await expect(page.getByRole('slider')).toBeVisible();
		await settled();
		const actions = await placeOf(page.getByRole('group', { name: 'Actions' }));
		const card = await placeOf(page.locator('main li').filter({ has: page.getByRole('slider') }));
		const history = await placeOf(page.getByRole('heading', { name: /^History/ }));
		const fields = await placeOf(page.locator('main dl').first());
		expect(card.y).toBeGreaterThanOrEqual(actions.y + actions.height);
		expect(card.y).toBeLessThan(history.y);
		if (size === DESKTOP) expect(card.width).toBe(288);
		else expect(card.y).toBeLessThan(fields.y);
	});

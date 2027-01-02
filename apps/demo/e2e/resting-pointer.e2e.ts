import { expect, type Locator, type Page } from '@playwright/test';
import { drawn, open, openBoard, set, standsStill, test } from './demo.ts';
import { catchPickers } from './picker.ts';

const booking = set.bookings.find(({ status }) => status === 'confirmed')!;
const few = { ...set, bookings: [booking] };

const entries = (page: Page) =>
	page.locator('[role=option], [role=menuitem]').filter({ visible: true });
const marked = (page: Page) => page.locator('[data-highlighted]').filter({ visible: true });

declare global {
	interface Window {
		late: { held: Array<{ entry: Element; event: PointerEvent }>; isHeld: boolean };
		isOverEntry: boolean;
	}
}

const reportsOf = async (page: Page) => {
	await page.addInitScript(() => {
		window.late = { held: [], isHeld: false };
		window.addEventListener(
			'pointerover',
			({ target }) => {
				window.isOverEntry =
					target instanceof Element && target.closest('[role=option], [role=menuitem]') !== null;
			},
			true
		);
		const keep = (event: PointerEvent) => {
			const { target: entry } = event;
			if (!(entry instanceof Element) || !entry.matches('[role=option], [role=menuitem]')) return;
			window.late.held.push({ entry, event });
			if (window.late.isHeld) event.stopImmediatePropagation();
		};
		window.addEventListener('pointerenter', keep, true);
	});
	const comes = async (entry: string) => {
		await expect
			.poll(() => page.evaluate(() => window.late.held.at(-1)?.entry.textContent))
			.toBe(entry);
		await drawn(page);
	};
	return {
		comes,
		forget: () => page.evaluate(() => void (window.late.held = [])),
		hold: () => page.evaluate(() => void (window.late = { held: [], isHeld: true })),
		release: async (typed: string) => {
			await expect
				.poll(() => page.evaluate(() => window.late.held.at(-1)?.entry.textContent ?? ''))
				.toMatch(/./);
			expect(await page.evaluate(() => window.late.held.at(-1)?.entry.textContent)).not.toBe(typed);
			await drawn(page);
			await page.evaluate(() => {
				window.late.isHeld = false;
				const { entry, event } = window.late.held.at(-1)!;
				const { clientX, clientY, pointerType } = event;
				entry.dispatchEvent(new PointerEvent('pointerenter', { clientX, clientY, pointerType }));
			});
			await drawn(page);
		}
	};
};

const openByKey = async (page: Page, trigger: Locator) => {
	await trigger.focus();
	await page.keyboard.press('Enter');
	await expect(marked(page)).toBeFocused();
};

const restOn = async (page: Page, trigger: Locator, at: number) => {
	await openByKey(page, trigger);
	const byKey = await marked(page).innerText();
	const entry = entries(page).nth(at);
	const text = await entry.innerText();
	expect(text).not.toBe(byKey);
	await standsStill(page);
	const { x, y, width, height } = (await entry.boundingBox())!;
	const place = { x: x + width / 2, y: y + height / 2 };
	await page.mouse.move(place.x, place.y, { steps: 2 });
	await expect(marked(page)).toHaveText(text);
	await page.keyboard.press('Escape');
	await expect(entries(page)).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => window.isOverEntry)).toBe(false);
	return { ...place, text, byKey };
};

const MENUS = [
	{
		what: 'the menu of a row',
		path: '/bookings',
		trigger: (page: Page) =>
			page.getByRole('button', { name: `Actions for BK-${booking.id}`, exact: true })
	},
	{
		what: 'the period of the overview',
		path: '/',
		trigger: (page: Page) => page.getByRole('combobox', { name: 'Period' })
	}
];

for (const { what, path, trigger } of MENUS)
	test(`${what} opened by key over a resting pointer keeps its entry until the pointer moves`, async ({
		page,
		start
	}) => {
		const reports = await reportsOf(page);
		await open(page, await start(few), { path });
		const { x, y, text, byKey } = await restOn(page, trigger(page), 2);
		await reports.forget();
		await openByKey(page, trigger(page));
		await standsStill(page);
		await page.mouse.move(x, y);
		await reports.comes(text);
		await expect(marked(page)).toHaveText(byKey);
		await page.mouse.move(x + 2, y);
		await expect(marked(page)).toHaveText(text);
	});

test.describe('an import', () => {
	test.beforeEach(({ page, browserName }) => catchPickers(page, browserName));

	const openColumn = async (page: Page) => {
		await openBoard(page, '/products/import', 'e2e/shop.html');
		const [chooser] = await Promise.all([
			page.waitForEvent('filechooser'),
			page.getByRole('button', { name: 'Choose file', exact: true }).click()
		]);
		const buffer = Buffer.from('Name,SKU,Price,Shelf\r\nMug,M-1,2,S1');
		await chooser.setFiles({ name: 'mugs.csv', mimeType: 'text/csv', buffer });
		return page.getByRole('combobox', { name: 'Field for Shelf', exact: true });
	};

	test('gives a column the field that the person typed, over a pointer that rests on another', async ({
		page
	}) => {
		const reports = await reportsOf(page);
		const column = await openColumn(page);
		await restOn(page, column, 4);
		await reports.hold();
		await openByKey(page, column);
		await page.keyboard.type('Supp');
		await reports.release('Supplier');
		await page.keyboard.press('Enter');
		await expect(column).toHaveText('Supplier');
	});

	test('keeps the entry of the keys while its list scrolls below a resting pointer, and the wheel gives it back', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1440, height: 420 });
		const reports = await reportsOf(page);
		const column = await openColumn(page);
		await restOn(page, column, 1);
		await openByKey(page, column);
		await reports.forget();
		await page.keyboard.press('End');
		await expect.poll(() => page.evaluate(() => window.late.held.length)).toBeGreaterThan(0);
		await drawn(page);
		await expect(marked(page)).toHaveText(await entries(page).last().innerText());
		await page.mouse.wheel(0, -400);
		await expect(marked(page)).toHaveText(await entries(page).nth(1).innerText());
	});
});

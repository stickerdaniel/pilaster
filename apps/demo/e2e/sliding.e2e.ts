import { expect, type Locator, type Page } from '@playwright/test';
import type { Room } from '../src/room.ts';
import { manifest, open, set, test } from './demo.ts';
import { openHouse } from './house-menu.ts';

const LENGTH = 3_600_000;
const few = { ...set, bookings: set.bookings.slice(0, 8) };
const room = few.rooms.find(({ id }) => id === manifest.R6.roomId) as Room;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

const hold = (page: Page, slot: 'drawer-content' | 'dialog-content') =>
	page.addStyleTag({
		content: `[data-slot=${slot}] { transition-duration: ${LENGTH}ms !important; }`
	});

const slideTo = (part: Locator, heightsLeft: number) =>
	part.evaluate(
		(element, { heightsLeft, length }) => {
			const slides = element.closest('[role=dialog]')?.getAnimations() ?? [];
			const at = (time: number) => {
				for (const slide of slides) slide.currentTime = time;
				return element.getBoundingClientRect();
			};
			const { top, height } = at(length - 1);
			for (let time = 0; time < length; time += length / 1000)
				if (at(time).top <= top + heightsLeft * height) break;
			return slides.length;
		},
		{ heightsLeft, length: LENGTH }
	);

const endSlide = (part: Locator) =>
	part.evaluate((element) => {
		for (const slide of element.closest('[role=dialog]')?.getAnimations() ?? []) slide.finish();
	});

const placeOf = async (part: Locator) => {
	const place = await part.boundingBox();
	if (!place) throw new Error('There is nothing to press');
	return place;
};

const pointAt = (page: Page, part: Locator, x: number, y: number) =>
	expect(async () => {
		await page.mouse.move(x - 1, y);
		await page.mouse.move(x, y);
		expect(await part.evaluate((element) => element.matches(':hover'))).toBe(true);
	}).toPass();

const pressAsItSlides = async (
	page: Page,
	part: Locator,
	{ heightsLeft = 0.9, aside = 0 } = {}
) => {
	await expect.poll(() => slideTo(part, heightsLeft)).toBeGreaterThan(0);
	const before = await placeOf(part);
	const x = before.x + before.width - 4;
	const y = before.y + before.height / 4;
	await pointAt(page, part, x, y);
	await page.mouse.down();
	await endSlide(part);
	const after = await placeOf(part);
	expect([after.x, after.y]).not.toEqual([before.x, before.y]);
	await page.mouse.move(x + aside, y);
	await page.mouse.up();
	return x > after.x + after.width || y > after.y + after.height;
};

const openAtRest = async (page: Page) => {
	await hold(page, 'dialog-content');
	await button(page, 'New booking').click();
	const cancel = button(page, 'Cancel');
	await expect.poll(() => slideTo(cancel, 0)).toBeGreaterThan(0);
	await endSlide(cancel);
	return cancel;
};

const countPresses = (part: Locator) =>
	part.evaluate((element) => {
		const presses: string[] = [];
		Object.assign(window, { presses });
		element.addEventListener('click', ({ type }) => presses.push(type));
	});
const pressesOf = (page: Page) => page.evaluate(() => Reflect.get(window, 'presses'));

test.use({ viewport: { width: 390, height: 844 } });

test('a button that slides away under the press does its work', async ({ page, start }) => {
	await open(page, await start(few), { path: `/rooms/${room.id}` });
	await hold(page, 'drawer-content');
	await page.getByRole('group', { name: 'Actions' }).getByText('Calendar link').click();
	const dialog = page.getByRole('dialog');
	expect(await pressAsItSlides(page, button(page, 'Make the link'))).toBe(true);
	await expect(dialog.getByRole('definition')).toHaveText(/\.ics$/);
	await expect(dialog.getByRole('heading')).toBeFocused();
});

for (const [heightsLeft, isAway] of [
	[0.9, true],
	[0.3, false]
] as const)
	test(`a name ticks its box once as it slides by ${heightsLeft} of its height`, async ({
		page,
		start
	}) => {
		await open(page, await start(few), { path: '/rooms' });
		await hold(page, 'drawer-content');
		const head = page.getByRole('columnheader', { name: 'Capacity', exact: true });
		await expect(head).toBeAttached();
		await button(page, 'Columns').click();
		const columns = page.getByRole('dialog', { name: 'Columns' });
		const name = columns.locator('label', { hasText: 'Capacity' });
		expect(await pressAsItSlides(page, name, { heightsLeft })).toBe(isAway);
		await expect(head).toHaveCount(0);
		await expect(columns.getByRole('checkbox', { name: 'Capacity' })).not.toBeChecked();
	});

test('a button in a panel from the side does its work at its edge', async ({ page, start }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page, await start(few), { path: '/bookings' });
	await hold(page, 'dialog-content');
	await page.getByRole('button', { name: 'New booking' }).click();
	await expect(page).toHaveURL(/\/bookings\/new$/);
	expect(await pressAsItSlides(page, button(page, 'Cancel'))).toBe(true);
	await expect(page).toHaveURL(/\/bookings$/);
});

test('a press that leaves a button at rest by a few pixels does nothing', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page, await start(few), { path: '/bookings' });
	const cancel = await openAtRest(page);
	const { x, y, width, height } = await placeOf(cancel);
	await page.mouse.move(x + width - 2, y + height / 2);
	await page.mouse.down();
	await page.mouse.move(x + width + 4, y + height / 2);
	await page.mouse.up();
	await button(page, 'Create booking').click();
	await expect(page.getByRole('dialog').locator('[aria-invalid=true]').first()).toBeFocused();
	await expect(page).toHaveURL(/\/bookings\/new$/);
});

test('a name in a form that lies in another form ticks its box once', async ({ page, start }) => {
	await open(page, await start(few), { path: '/bookings/new' });
	const picker = page.getByRole('combobox', { name: 'Room', exact: true });
	await picker.click();
	await hold(page, 'drawer-content');
	await page.getByRole('option', { name: 'New room' }).click();
	const inner = page.getByRole('dialog', { name: 'New room' });
	const intercom = inner.locator('label', { hasText: 'Intercom' });
	const box = inner.getByRole('checkbox', { name: 'Intercom' });
	await expect(box).not.toBeChecked();
	await intercom.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	expect(await pressAsItSlides(page, intercom)).toBe(true);
	await expect(box).toBeChecked();
});

for (const gone of ['a hidden button', 'a closed panel'])
	test(`a press on ${gone} does nothing, also at the next press`, async ({ page, start }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page, await start(few), { path: '/bookings' });
		const cancel = await openAtRest(page);
		await cancel.hover();
		const { x, y, width, height } = await placeOf(cancel);
		await countPresses(cancel);
		await page.mouse.down();
		await cancel.evaluate((element: HTMLElement, isHidden) => {
			if (isHidden) element.style.display = 'none';
			else element.closest('[data-dialog-portal]')?.remove();
		}, gone === 'a hidden button');
		await page.mouse.up();
		await page.mouse.click(x + width / 2, y + height / 2);
		expect(await pressesOf(page)).toEqual([]);
	});

test.describe('a notice', () => {
	const notices = [
		{ key: 'lift', text: 'The lift is out of order.', opens: { resourceName: 'Repairs', id: '1' } },
		{ key: 'kitchen', text: 'The kitchen is closed today.' }
	];
	const openNotices = async (page: Page) => {
		await page.addInitScript(
			(list) => localStorage.setItem('house-notices', list),
			JSON.stringify(notices.map((notice) => ({ ...notice, at: Date.now() - 60_000 })))
		);
		await openHouse(page);
		await hold(page, 'drawer-content');
		await button(page, 'Open sidebar, notices: 2 unread').click();
		await button(page, 'Notices, 2 unread').click();
		return page.getByRole('dialog', { name: /^Notices/ });
	};

	test('opens once when its link slides under the press', async ({ page }) => {
		const panel = await openNotices(page);
		const link = panel.getByRole('link');
		await countPresses(link);
		expect(await pressAsItSlides(page, link, { heightsLeft: 3 })).toBe(true);
		await expect(page).toHaveURL(/\/repairs\/1$/);
		expect(await pressesOf(page)).toEqual(['click']);
	});

	test('stays closed when the press leaves its sliding link', async ({ page }) => {
		const panel = await openNotices(page);
		await pressAsItSlides(page, panel.getByRole('link'), { heightsLeft: 3, aside: 300 });
		const kitchen = panel.getByRole('listitem').filter({ hasText: 'The kitchen' });
		await kitchen.getByRole('button', { name: 'Remove' }).click();
		await expect(kitchen).toHaveCount(0);
		await expect(page).toHaveURL(/\/rooms$/);
	});
});

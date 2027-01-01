import { expect, type Page } from '@playwright/test';
import { firstFocus, open, quotedSet, set, tabTo, test, write } from './demo.ts';

const few = { ...quotedSet, bookings: set.bookings.slice(0, 8) };
const LINES = Array.from({ length: 500 }, (_, index) => `\t"${index + 1}": 0,`);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

const fits = async (page: Page) => {
	const [content, room] = await page.evaluate(() => {
		const { scrollWidth, clientWidth } = document.documentElement;
		return [scrollWidth, clientWidth] as const;
	});
	expect(content).toBeLessThanOrEqual(room);
};

for (const width of [1440, 390]) {
	test(`500 pasted lines stand beside their numbers, and Tab leaves the code at ${width} px`, async ({
		page,
		start,
		browserName
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: '/locations/2/edit' });
		await firstFocus(page);
		const code = page.getByRole('textbox', { name: 'Door sign' });
		await tabTo(code);
		await page.keyboard.insertText(LINES.join('\n'));
		const numbers = page.locator('pre').filter({ hasText: /^1\s/ });
		const box = page.locator('div:has(> pre)').filter({ has: code }).first();
		await expect(numbers).toHaveText(LINES.map((_, index) => index + 1).join('\n'));
		const [inCode, inNumbers] = await Promise.all(
			[code, numbers].map((part) =>
				part.evaluate((node) => ({
					height: node.scrollHeight,
					top: node.getBoundingClientRect().top,
					line: getComputedStyle(node).lineHeight
				}))
			)
		);
		expect(inCode).toEqual(inNumbers);
		if (browserName === 'webkit') {
			await page.keyboard.press('Enter');
			await page.keyboard.press('Backspace');
		}
		await expect
			.poll(() => box.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop))
			.toBeLessThan(20);
		await fits(page);

		await page.keyboard.press('Shift+Tab');
		await expect(button(page, 'Add a line to details')).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(code).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(code).not.toBeFocused();
		await expect(code).toHaveValue(LINES.join('\n'));
		await button(page, 'Save').click();
		await expect(code).toHaveCount(0);

		const region = page.getByRole('region', { name: 'Door sign, json' });
		await tabTo(region);
		await page.keyboard.press('End');
		await expect.poll(() => region.evaluate((node) => node.scrollTop)).toBeGreaterThan(5000);
		await fits(page);
	});

	test(`the keyboard alone makes a part with a price and a country at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(few), { path: '/parts/new' });
		await write(page.getByRole('textbox', { name: 'Name' }), 'Latch');
		await tabTo(page.getByRole('textbox', { name: 'Price' }));
		await page.keyboard.type('1.234,56 €');
		await page.keyboard.press('Tab');
		const country = page.locator('button').and(page.getByRole('combobox', { name: 'Made in' }));
		await expect(country).toBeFocused();
		await page.keyboard.press('Enter');
		await page.keyboard.type('germ');
		await expect(page.getByRole('option')).toHaveText(['Germany']);
		await expect(page.getByRole('listbox')).toBeInViewport({ ratio: 1 });
		await page.keyboard.press('Enter');
		await expect(country).toHaveText('Germany');
		await tabTo(page.getByRole('textbox', { name: 'Shop page' }));
		await page.keyboard.type('https://parts.example/latch');
		await fits(page);
		await tabTo(button(page, 'Create part'));
		await page.keyboard.press('Enter');
		await expect(country).toHaveCount(0);
		const row = page.getByRole('row').filter({ hasText: 'Latch' });
		await expect(row).toContainText('€1,234.56');
		await row.getByText('Latch', { exact: true }).click();
		await expect(page.getByRole('definition').filter({ hasText: 'Germany' })).toBeVisible();
	});
}

test('a person reaches the whole bar of the form above a long code on a phone', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await open(page, await start(few), { path: '/locations/1/edit' });
	await firstFocus(page);
	const code = page.getByRole('textbox', { name: 'Door sign' });
	await expect(code).toBeVisible();
	const cancel = button(page, 'Cancel');
	const edgeOf = async (part: typeof code) => (await part.boundingBox()) ?? { y: 0, height: 0 };
	const [behind, bar] = await Promise.all([edgeOf(code), edgeOf(cancel)]);
	expect(behind.y + behind.height).toBeGreaterThan(bar.y + bar.height);
	const isFree = await cancel.evaluate((node) => {
		const { left, top, height } = node.getBoundingClientRect();
		return node.contains(document.elementFromPoint(left + 10, top + height / 2));
	});
	expect(isFree).toBe(true);
});

test('the button beside a stored slug opens it and puts the cursor into it', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: '/locations/1/edit' });
	await firstFocus(page);
	const slug = page.getByRole('textbox', { name: 'Slug' });
	await expect(slug).not.toBeEditable();
	await tabTo(button(page, 'Change the slug'));
	await page.keyboard.press('Enter');
	await expect(slug).toBeFocused();
	await expect(slug).toBeEditable();
	await page.keyboard.press('End');
	await page.keyboard.type('-1');
	await expect(slug).toHaveValue('amber-kitchen-1');
});

test('a pasted text that is too long stays whole, and the form says by how much', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: '/locations/1/edit' });
	await firstFocus(page);
	await button(page, 'Change the slug').click();
	const limits = { Name: 100, Slug: 60, 'Door sign': 10_000, 'Text of the old website': 20_000 };
	for (const [name, most] of Object.entries(limits)) {
		const input = page.getByRole('textbox', { name });
		await input.press('ControlOrMeta+A');
		await page.keyboard.insertText('x'.repeat(most + 2));
		await expect(input).toHaveValue('x'.repeat(most + 2));
	}
	await expect(page.getByText('2 characters too many', { exact: true })).toHaveCount(4);
	await button(page, 'Save').click();
	await expect(page.getByRole('textbox', { name: 'Name' })).toBeFocused();
	await expect(page.getByRole('alert')).toHaveText(
		Object.values(limits).map((most) => `Shorten this to ${most.toLocaleString('en')} characters.`)
	);
});

test('the page of a shop opens in a new tab, and the record stays', async ({ page, start }) => {
	await page
		.context()
		.route('https://parts.example/**', (route) => route.fulfill({ body: 'Shop' }));
	await open(page, await start(few), { path: '/parts/1' });
	const link = page.getByRole('link', { name: 'https://parts.example/hinge' });
	const [shop] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
	await expect(shop).toHaveURL('https://parts.example/hinge');
	expect(await shop.evaluate(() => window.opener)).toBeNull();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hinge');
});

test('the copy button stands beside the end of an address and an id of any length', async ({
	page,
	start
}) => {
	const [firm] = set.firms as [(typeof set.firms)[number]];
	const long = {
		...firm,
		id: 'b4711a08-2f44-4c1e-9d3b-5a6f7c8e9012',
		contact: 'reservations@northwharf-harbor-rooms.example'
	};
	await page.setViewportSize({ width: 390, height: 844 });
	await open(page, await start({ ...quotedSet, firms: [...set.firms, long] }), {
		path: `/firms/${long.id}`
	});
	for (const name of ['Copy Contact', 'Copy ID']) {
		const alone = await page.getByRole('button', { name }).evaluate((button) => {
			const value = button.closest('dd');
			if (!value) throw new Error('the button stands outside of the values');
			const text = document.createRange();
			const words = document.createTreeWalker(value, NodeFilter.SHOW_TEXT).nextNode();
			if (!words) throw new Error('the value has no text');
			text.selectNodeContents(words);
			const widths = Array.from({ length: 300 }, (_, index) => 80 + index);
			return widths.filter((width) => {
				value.style.width = `${width}px`;
				const end = [...text.getClientRects()].at(-1);
				const { left, right, top, bottom } = button.getBoundingClientRect();
				const isBeside = end && top < end.top && bottom > end.bottom && left >= end.right;
				return !isBeside || right > value.getBoundingClientRect().right + 1;
			});
		});
		expect(alone, name).toEqual([]);
	}
});

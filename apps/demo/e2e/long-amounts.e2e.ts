import { expect, type Page } from '@playwright/test';
import { openBoard, test } from './demo.ts';
import type { Sale } from './sales.ts';

const COLUMN_FROM = 1152;

const openSales = async (page: Page, path: string, sold: readonly Sale[]) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.addInitScript((sold) => localStorage.setItem('sold', sold), JSON.stringify(sold));
	await openBoard(page, path, 'e2e/sales.html');
	if (path === '/products' && (page.viewportSize()?.width ?? 0) < COLUMN_FROM)
		await page.getByRole('button', { name: 'Numbers', exact: true }).click();
	await expect(page.getByRole('slider')).toBeVisible();
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
};

const collisions = (page: Page) =>
	page.evaluate(() => {
		const texts = (card: Element) => {
			const found: Array<{ readonly text: string; readonly box: DOMRect }> = [];
			const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
			while (walk.nextNode()) {
				const { currentNode: node } = walk;
				const text = node.textContent?.trim();
				const parent = node.parentElement;
				if (!text || !parent || parent.closest('[role="slider"], [role="progressbar"]')) continue;
				if (parent.getBoundingClientRect().width <= 1) continue;
				const range = document.createRange();
				range.selectNodeContents(node);
				found.push({ text, box: range.getBoundingClientRect() });
			}
			return found;
		};
		const cards = [...document.querySelectorAll('li, section')].filter(
			(card) => card.querySelectorAll('h2').length === 1
		);
		return cards.flatMap((card) => {
			const { right } = card.getBoundingClientRect();
			const inner = right - Number.parseFloat(getComputedStyle(card).paddingRight);
			const all = texts(card);
			return all.flatMap(({ text, box }, at) => [
				...(box.right > inner + 1 ? [`${text} leaves its card`] : []),
				...all
					.slice(at + 1)
					.filter(
						({ box: other }) =>
							Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1 &&
							Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 4
					)
					.map((other) => `${text} lies over ${other.text}`)
			]);
		});
	});

const AMOUNTS = [
	[48_253.5, 33_100.25],
	[1_248_253.5, 99_000],
	[9_999_999.99, 8_888_888.88]
] as const;

for (const [path, place] of [
	['/', 'the dashboard'],
	['/products', 'the numbers of a list'],
	['/suppliers/oak', 'the page of a record']
] as const)
	for (const width of [320, 390, 1024, 1440])
		test(`a long amount stays clear of its neighbours on ${place} at ${width} px`, async ({
			page
		}) => {
			await page.setViewportSize({ width, height: 900 });
			for (const [now, before] of AMOUNTS) {
				await openSales(page, path, [
					{ price: now, daysAgo: 3 },
					{ price: before, daysAgo: 40 }
				]);
				expect(await collisions(page)).toEqual([]);
			}
		});

test('a short number keeps its badge beside it on a phone', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openSales(page, '/', [
		{ price: 200, daysAgo: 3 },
		{ price: 38, daysAgo: 4 },
		{ price: 164, daysAgo: 40 }
	]);
	const card = page.getByRole('listitem').filter({ hasText: 'Products sold' });
	const number = await card.getByText('2', { exact: true }).boundingBox();
	const badge = await card.locator('[data-slot="badge"]').boundingBox();
	expect(badge?.y).toBeGreaterThanOrEqual(number?.y ?? Infinity);
	expect((badge?.y ?? Infinity) + (badge?.height ?? 0)).toBeLessThanOrEqual(
		(number?.y ?? 0) + (number?.height ?? 0)
	);
});

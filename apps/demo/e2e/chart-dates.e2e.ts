import { expect } from '@playwright/test';
import { open, test, three } from './demo.ts';

const NARROWEST = 200;
const WIDEST = 640;
const ON_A_PHONE = 358;
const IN_A_THIRD = 270;

for (const [locale, period, each, most] of [
	['en-US', 'last 30 days', 'day', 5],
	['en-US', 'last 7 days', 'day', 4],
	['en-US', 'last 90 days', 'week', 5],
	['en-US', 'last 12 months', 'month', 5],
	['en-GB', 'last 12 months', 'month', 5]
] as const)
	test.describe(`in ${locale}`, () => {
		test.use({ locale, viewport: { width: 1440, height: 900 } });

		test(`the dates under ${period} stay apart in a card of any width`, async ({ page, start }) => {
			const path = `/overview?period=${period.replaceAll(' ', '+')}`;
			await open(page, await start(three), { path });
			const title = page.getByRole('link', { name: 'Bookings held over time' });
			const card = page.locator('section').filter({ has: title });
			await expect(card.getByRole('slider')).toHaveAccessibleName(new RegExp(`per ${each}$`));
			const shown = await card.evaluate(
				async (card, [from, to]) => {
					await document.fonts.ready;
					const chart = card
						.querySelector('[role="slider"], input[type="range"]')
						?.closest('.grid');
					const dates = [...(chart?.lastElementChild?.children ?? [])];
					card.style.flex = 'none';
					return Array.from({ length: to - from + 1 }, (_, more) => {
						card.style.width = `${from + more}px`;
						const boxes = dates.map((date) => {
							const { left, right, width } = date.getBoundingClientRect();
							return { left, right, width, isCut: date.scrollWidth > date.clientWidth };
						});
						const seen = boxes.filter(({ width }) => width > 0);
						return {
							width: from + more,
							count: seen.length,
							hasLast: seen.at(-1) === boxes.at(-1),
							isCut: seen.some(({ isCut }) => isCut),
							gap: Math.min(...seen.slice(1).map(({ left }, at) => left - (seen[at]?.right ?? 0)))
						};
					});
				},
				[NARROWEST, WIDEST] as const
			);
			expect(shown.filter(({ gap }) => gap < 2)).toEqual([]);
			expect(shown.filter(({ hasLast, isCut }) => !hasLast || isCut)).toEqual([]);
			expect(shown.filter(({ width, count }) => width >= ON_A_PHONE && count < most)).toEqual([]);
			expect(shown.filter(({ width, count }) => count < (width < IN_A_THIRD ? 2 : 3))).toEqual([]);
		});
	});

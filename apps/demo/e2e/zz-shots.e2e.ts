import { expect, type Page } from '@playwright/test';
import { open, set, test } from './demo.ts';

const OUT = process.env['SHOTS'] ?? 'shots';
const SIDE = process.env['SIDE'] === 'before' ? 'before' : 'after';
const [first] = set.bookings.filter(({ status }) => status === 'confirmed');
const few = { ...set, bookings: first ? [{ ...first, code: 'BK-1' }] : [] };

for (const width of [1440, 390])
	for (const theme of ['light', 'dark'] as const)
		test.describe(`${width} ${theme}`, () => {
			test.use({
				viewport: { width, height: width === 390 ? 844 : 900 },
				colorScheme: theme,
				hasTouch: width === 390,
				contextOptions: { reducedMotion: 'reduce' }
			});
			const shot = async (page: Page, name: string) => {
				await page.mouse.move(width - 1, 1);
				await page.waitForTimeout(600);
				await page.screenshot({ path: `${OUT}/${SIDE}-${name}-${width}-${theme}.png` });
			};

			test('the page after a booking is repeated', async ({ page, start }) => {
				const { settled } = await open(page, await start(few));
				await settled(/./);
				await page.getByRole('button', { name: /^Actions for BK-1$/ }).click();
				await page.getByRole('menuitem', { name: 'Repeat', exact: true }).click();
				await page.getByLabel('New bookings').fill('1');
				await page.getByRole('button', { name: 'Repeat booking' }).click();
				await expect(page.getByText('BK-1 repeated')).toBeVisible();
				if (SIDE === 'after')
					await expect(page.getByRole('heading', { level: 1 })).toHaveText(/BK-2/);
				await shot(page, 'repeated');
			});
		});

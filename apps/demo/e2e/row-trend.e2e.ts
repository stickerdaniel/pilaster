import { expect } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { generateFixtures } from '../src/fixtures.ts';
import { open, test } from './demo.ts';

const HOUR = 3_600_000;
const COLUMN = 'Bookings held, last 7 days';
const { set } = Effect.runSync(generateFixtures(Math.floor(Date.now() / HOUR) * HOUR, 1000));

for (const [width, height] of [
	[1440, 900],
	[390, 844]
] as const)
	test(`the rows stand before their numbers, and nothing moves when the bars arrive at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		const asked: string[] = [];
		page.on('request', (request) => {
			if (request.postData()?.includes('"tag":"BookingTally"')) asked.push(request.url());
		});
		const { answer, settled } = await open(page, await start(set), {
			path: '/rooms',
			held: ['BookingTally', 'RepairTally']
		});
		const places = () =>
			page.locator('thead th, tbody tr, tbody td:nth-child(2)').evaluateAll((parts) =>
				parts.map((part) => {
					const { x, y, width, height } = part.getBoundingClientRect();
					return [part.tagName, x, y, width, height];
				})
			);
		await expect(page.locator('tbody [data-row-link]')).toHaveCount(25);
		await expect(page.locator('tbody .bg-chart')).toHaveCount(0);
		const before = await places();
		answer();
		await expect(page.getByText(/in 7 days, day by day:/)).toHaveCount(25);
		await settled();
		expect(await places()).toEqual(before);
		expect(asked).toHaveLength(1);

		const bars = page.locator('tbody .bg-chart').first();
		await expect(bars).toBeInViewport();
		const table = page.locator('[data-slot="table-container"]');
		await table.evaluate((box) => box.scrollTo({ left: box.scrollWidth }));
		if (width === 390) await expect(bars).not.toBeInViewport();
		else await expect(bars).toBeInViewport();
		await expect(page.getByRole('columnheader', { name: COLUMN })).toHaveCount(1);
	});

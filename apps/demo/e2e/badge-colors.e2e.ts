import { expect } from '@playwright/test';
import { open, set, test } from './demo.ts';

const STATUSES = ['Confirmed', 'Requested', 'Declined', 'Canceled'];

for (const look of ['light', 'dark'] as const)
	test(`each status of a booking has a color of its own in the ${look} look`, async ({
		page,
		start
	}) => {
		await page.emulateMedia({ colorScheme: look });
		await open(page, await start({ ...set, bookings: set.bookings.slice(0, 40) }));
		const colors = new Set<string>();
		for (const status of STATUSES) {
			const badge = page.getByRole('cell', { name: status, exact: true }).first();
			await expect(badge).toBeVisible();
			colors.add(
				await badge
					.getByText(status)
					.evaluate(
						(node) => `${getComputedStyle(node).color} ${getComputedStyle(node).backgroundColor}`
					)
			);
		}
		expect([...colors]).toHaveLength(STATUSES.length);
	});

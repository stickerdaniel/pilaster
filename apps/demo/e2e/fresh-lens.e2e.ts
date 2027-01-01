import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, set, test, type Demo } from './demo.ts';

const DAY = 24 * 3_600_000;
const ROUND = 16_000;
const NAMES = ['Lamp', 'Door', 'Sink'];
const [first] = set.repairs as [(typeof set.repairs)[number]];
const few = {
	...set,
	quotes: [],
	bookings: set.bookings.slice(0, 8),
	repairs: NAMES.map((title, index) => ({
		...first,
		id: title.toLowerCase(),
		title,
		due: new Date(Date.now() + (index - 60) * DAY).toISOString().slice(0, 10),
		cost: 20,
		internal: false,
		archived: false,
		revision: 1
	}))
};

const names = (page: Page) => page.locator('tbody td a[href^="/repairs/"]');
const round = async (page: Page, demo: Demo) => {
	const answers = () =>
		demo.traffic.filter(({ asked, answered }) => asked.includes('"tag":"RepairPage"') && answered)
			.length;
	const before = answers();
	await page.clock.runFor(ROUND);
	await expect.poll(answers).toBeGreaterThan(before);
	await page.evaluate(() => new Promise(requestAnimationFrame));
};

const works: ReadonlyArray<
	readonly [string, (page: Page) => Promise<unknown>, (page: Page) => Promise<unknown>]
> = [
	[
		'a ticked row',
		(page) => page.getByRole('checkbox', { name: 'Select Sink' }).click(),
		(page) => page.getByRole('checkbox', { name: 'Select Sink' }).click()
	],
	[
		'the menu of a row',
		(page) => page.getByRole('button', { name: 'Actions for Sink' }).click(),
		(page) => page.keyboard.press('Escape')
	],
	[
		'the popover of the columns',
		async (page) => {
			await page.getByRole('button', { name: 'Columns' }).click();
			await expect(page.locator('[data-slot=popover-content]')).toBeVisible();
		},
		(page) => page.keyboard.press('Escape')
	],
	[
		'the editor of a cell',
		async (page) => {
			await page.locator('[data-cell="cost"]').last().focus();
			await page.keyboard.press('Enter');
			await expect(page.locator('[data-cell-value] input')).toBeFocused();
			await page.keyboard.type('4');
		},
		(page) => page.keyboard.press('Escape')
	]
];

test('the work of another person arrives in an open lens', async ({ page, start }) => {
	const demo = await start(few);
	await page.clock.install();
	await open(page, demo, { path: '/overdue' });
	await expect(names(page)).toHaveText(NAMES);
	await Effect.runPromise(demo.client.ArchiveRepair({ id: 'lamp' }));
	await round(page, demo);
	await expect(names(page)).toHaveText(['Door', 'Sink']);
});

for (const [name, begin, end] of works)
	test(`${name} keeps the rows of a lens still, and the next round after it has the work of others`, async ({
		page,
		start
	}) => {
		const demo = await start(few);
		await page.clock.install();
		await open(page, demo, { path: '/overdue' });
		await expect(names(page)).toHaveText(NAMES);
		await begin(page);
		await Effect.runPromise(demo.client.ArchiveRepair({ id: 'lamp' }));
		await round(page, demo);
		await round(page, demo);
		await expect(names(page)).toHaveText(NAMES);
		await end(page);
		await round(page, demo);
		await expect(names(page)).toHaveText(['Door', 'Sink']);
	});

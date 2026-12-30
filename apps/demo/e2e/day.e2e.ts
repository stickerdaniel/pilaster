import { expect, type Page } from '@playwright/test';
import { TODAY } from '../../../test-day.ts';
import { open, test } from './demo.ts';

const MINUTES = 5 * 60_000;

const timesOf = (page: Page) => page.evaluate(() => [Date.now(), new Date().getTime()]);
const expectToday = (times: readonly number[]) => {
	for (const at of times) {
		expect(at).toBeGreaterThanOrEqual(TODAY);
		expect(at).toBeLessThan(TODAY + MINUTES);
	}
};

test('the test and each of its pages begin on the same day', async ({ browser, page, few }) => {
	await open(page, few);
	expectToday([Date.now(), ...(await timesOf(page))]);
	const other = await browser.newPage();
	await open(other, few);
	expectToday(await timesOf(other));
	await other.close();
});

test('a stopped clock begins on that day too', async ({ page, few }) => {
	await page.clock.install();
	await open(page, few);
	expectToday(await timesOf(page));
	await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
	const [stopped] = await timesOf(page);
	await page.clock.runFor(1000);
	expect((await timesOf(page))[0]).toBe((stopped ?? 0) + 1000);
	await page.reload();
	expectToday(await timesOf(page));
});

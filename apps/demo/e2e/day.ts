import { test as base } from '@playwright/test';
import { beginToday, moveDate } from '../../../test-day.ts';

let ahead = beginToday();

export { base as testOnRealDay };

export const test = base.extend<{ today: void }>({
	browser: [
		async ({ browser }, use) => {
			const open = browser.newContext.bind(browser);
			browser.newContext = async (options) => {
				const context = await open(options);
				await context.addInitScript(moveDate, ahead);
				return context;
			};
			await use(browser);
		},
		{ scope: 'worker' }
	],
	today: [
		async ({}, use) => {
			ahead = beginToday();
			await use();
		},
		{ auto: true }
	]
});

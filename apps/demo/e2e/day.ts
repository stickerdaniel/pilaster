import { test as base } from '@playwright/test';
import { beginToday, moveDate } from '../../../test-day.ts';

let ahead = beginToday();

export { base as testOnRealDay };

const takeBlurAway = () => {
	const plain = new CSSStyleSheet();
	plain.replaceSync('* { backdrop-filter: none !important }');
	document.adoptedStyleSheets.push(plain);
};

export type Drawn = { blur: boolean };

export const test = base.extend<{ today: void }, Drawn>({
	blur: [false, { option: true, scope: 'worker' }],
	browser: [
		async ({ browser, blur }, use) => {
			const open = browser.newContext.bind(browser);
			browser.newContext = async (options) => {
				const context = await open(options);
				await context.addInitScript(moveDate, ahead);
				if (!blur) await context.addInitScript(takeBlurAway);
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

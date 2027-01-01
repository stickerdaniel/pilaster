import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, serve, test as base, visit, type Demo } from '../e2e/demo.ts';
import { generateFixtures } from '../src/fixtures.ts';
import { AppRoute } from '../src/pages.ts';
import { LOOKS, type Size } from './canvas.ts';
import { screensOf, type Screen } from './screens.ts';

const HOUR = 3_600_000;
const SIZES: Readonly<Record<Size, object>> = {
	desktop: { viewport: { width: 1440, height: 900 } },
	phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5 }
};
const APP_CODE = /\/assets\/index-[^/]+\.js$/;

const test = base.extend<object, { demo: Demo }>({
	demo: [
		({ browser }, use) =>
			serve(browser, async (start) => {
				const now = Math.floor(Date.now() / HOUR) * HOUR;
				const { set } = await Effect.runPromise(generateFixtures(now, 1000));
				await use(await start(set));
			}),
		{ scope: 'worker', timeout: 120_000 }
	]
});

const unfinishedOn = (page: Page) =>
	page.evaluate(async () => {
		await document.fonts.ready;
		const parts = '[data-slot=skeleton], [aria-busy=true], .page-progress';
		const texts =
			/(Loading|Opening)[\w ]*\.\.\.|Failed to load[\w ]*|[\w ]*did not arrive|You are editing this in another tab/gi;
		return [
			...[...document.querySelectorAll(parts)].map(({ outerHTML }) => outerHTML),
			...(document.body.innerText.match(texts) ?? [])
		];
	});

const draws = (size: Size, { name, path, shows, press, clicks, rows }: Screen) =>
	test(name, async ({ page, demo }, info) => {
		const [list = path, afterId] = path.split('/:id');
		const { settled } = await open(page, demo, { path: list });
		const ready = async (part: string) => {
			await expect(page.locator(part).first()).toBeVisible();
			await expect(async () => {
				await settled(APP_CODE);
				expect(await unfinishedOn(page)).toEqual([]);
			}).toPass({ timeout: 45_000 });
		};
		if (afterId !== undefined) {
			const link = page.locator('[data-row-link]').nth(rows?.[size] ?? 0);
			await visit(page, `${await link.getAttribute('href')}${afterId}`);
		}
		if (press) {
			await ready('h1');
			await page.keyboard.press(press);
		}
		for (const part of clicks?.[size] ?? []) {
			await ready(part);
			await page.locator(part).click();
		}
		await ready(shows);
		for (const look of LOOKS) {
			await page.emulateMedia({ colorScheme: look });
			await expect(page.locator('html.dark')).toHaveCount(look === 'dark' ? 1 : 0);
			const body = await page.screenshot({ type: 'webp', quality: 60, animations: 'disabled' });
			await info.attach(look, { body, contentType: 'image/webp' });
		}
	});

const groups = Map.groupBy(screensOf(AppRoute.routes), ({ group }) => group);
for (const size of ['desktop', 'phone'] as const)
	test.describe(size, () => {
		test.use(SIZES[size]);
		for (const [group, screens] of groups)
			test.describe(group, () => screens.forEach((screen) => draws(size, screen)));
	});

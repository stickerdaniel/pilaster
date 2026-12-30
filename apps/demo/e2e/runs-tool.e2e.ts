import { expect, type Page } from '@playwright/test';
import { open, set, tabTo, test, visit } from './demo.ts';

const priced = set.repairs
	.filter(({ archived, cost }) => !archived && cost !== null)
	.map((repair) => ({ ...repair, internal: false }));
const fixtures = (count: number, unpriced = 0) => ({
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: priced
		.slice(0, count)
		.map((repair, index) => (index < unpriced ? { ...repair, cost: null } : repair))
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const opener = (page: Page) => page.getByRole('button', { name: /^Your actions/ });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Your actions' });
const boxes = (page: Page) => page.locator('tbody').getByRole('checkbox');
const ticked = (page: Page) => page.locator('tbody').getByRole('checkbox', { checked: true });

const PAGE = 25;
const planOnAll = async (page: Page, count: number) => {
	const title = `Plan ${count} repairs`;
	await expect(boxes(page)).toHaveCount(Math.min(count, PAGE));
	await page.getByRole('checkbox', { name: 'Select this page' }).click();
	const all = button(page, `Select all ${count}`);
	if (count > PAGE) await all.click();
	await button(page, `Actions for ${count} selected repairs`).click();
	await page.getByRole('menuitem', { name: title }).click();
	const question = page.getByRole('dialog', { name: title });
	await question.getByLabel('Due on').fill('2027-03-01');
	return { question, start: button(page, title) };
};

const WAYS = [
	{ width: 1440, text: '0 of 8' },
	{ width: 390, text: '0%' }
];

for (const { width, text } of WAYS)
	test(`the question shrinks into the button of the action at ${width} px, and a click works meanwhile`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await page.addInitScript(() => {
			const { animate } = Element.prototype;
			Element.prototype.animate = function (...given) {
				const animation = animate.apply(this, given);
				if (this.closest('[role=dialog]') === this) {
					animation.pause();
					Object.assign(window, { shrinking: animation });
				}
				return animation;
			};
			addEventListener('transitionrun', ({ target }) => {
				if (!(target instanceof Element) || !target.matches('[role=dialog][inert]')) return;
				if ('shrinking' in window) return;
				for (const closing of target.getAnimations()) closing.pause();
			});
		});
		await open(page, await start(fixtures(8)), { path: '/repairs' });
		await expect(boxes(page)).toHaveCount(8);
		await expect(opener(page)).toHaveCount(0);
		const { question, start: press } = await planOnAll(page, 8);
		await page.route('**/api/', async (route) => {
			if (!route.request().postData()?.includes('"tag":"PilasterPulse"')) return route.continue();
			await new Promise((resolve) => setTimeout(resolve, 2000));
			return route.continue();
		});
		await press.click();
		await page.waitForFunction(() => 'shrinking' in window);
		await expect(opener(page)).toBeVisible();
		await expect(opener(page).getByText(text, { exact: true })).toBeVisible();
		await expect(question).toHaveCount(1);
		const ends = await page.evaluate(() => {
			const { shrinking } = window as unknown as { shrinking: Animation };
			const middleOf = (element: Element | null | undefined) => {
				const { left, top, width, height } =
					element?.getBoundingClientRect() ?? new DOMRect(-1e4, -1e4);
				return [left + width / 2, top + height / 2] as const;
			};
			const { effect } = shrinking;
			shrinking.currentTime = Number(effect?.getComputedTiming().endTime) - 1;
			const [x, y] = middleOf((effect as KeyframeEffect).target);
			const [toX, toY] = middleOf(document.querySelector('header button[aria-label^="Your"]'));
			return Math.hypot(x - toX, y - toY);
		});
		expect(ends).toBeLessThan(8);
		await boxes(page).nth(2).click();
		await expect(boxes(page).nth(2)).not.toBeChecked();
		await expect(question).toHaveCount(1);
		await page.evaluate(() => (window as unknown as { shrinking: Animation }).shrinking.finish());
		await expect(question).toHaveCount(0);
	});

test('with less motion the question closes at once and the button stands there', async ({
	page,
	start
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.addInitScript(() => {
		const { animate } = Element.prototype;
		Element.prototype.animate = function (...given) {
			if (this.closest('[role=dialog]') === this) Object.assign(window, { moved: true });
			return animate.apply(this, given);
		};
	});
	await open(page, await start(fixtures(8)), { path: '/repairs' });
	const { question, start: press } = await planOnAll(page, 8);
	await press.click();
	await expect(question).toHaveCount(0);
	await expect(opener(page)).toBeVisible();
	expect(await page.evaluate(() => 'moved' in window)).toBe(false);
});

test('the panel that opens by itself leaves the keyboard alone, and the list works beside it', async ({
	page,
	start
}) => {
	await open(page, await start(fixtures(46, 3)), { path: '/repairs' });
	const { start: press } = await planOnAll(page, 46);
	const reached = await page.evaluateHandle(() => {
		const targets: Node[] = [];
		document.addEventListener('focusin', ({ target }) => {
			if (target instanceof Node) targets.push(target);
		});
		return targets;
	});
	await press.click();
	await expect(panel(page)).toBeVisible();
	await expect(panel(page).locator(':focus')).toHaveCount(0);
	expect(
		await panel(page).evaluate(
			(node, targets) => targets.some((target) => node.contains(target)),
			reached
		)
	).toBe(false);
	await expect(panel(page)).toContainText('43 done, 3 left out. The 3 stay selected in the list.');
	const before = await ticked(page).count();
	await boxes(page).first().click();
	await expect(ticked(page)).not.toHaveCount(before);
	await expect(opener(page)).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Escape');
	await expect(panel(page)).toHaveCount(0);

	await tabTo(opener(page));
	await page.keyboard.press('Enter');
	await expect(panel(page).locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(panel(page)).toHaveCount(0);
	await expect(opener(page)).toBeFocused();
});

test('a phone shows the panel as a sheet within its width, and "Show in list" leads to the list', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 390, height: 800 });
	const demo = await start(fixtures(46, 3));
	await open(page, demo, { path: '/repairs' });
	const { start: press } = await planOnAll(page, 46);
	await press.click();
	await expect(panel(page)).toContainText('43 done, 3 left out.');
	await button(page, 'Close').click();
	await expect(panel(page)).toHaveCount(0);
	await visit(page, '/rooms');
	await opener(page).click();
	await expect(panel(page)).toBeVisible();
	const { width = 0 } = (await panel(page).boundingBox()) ?? {};
	expect(width).toBe(390);
	const show = button(page, 'Show 3 left out');
	if ((await show.count()) > 0) await show.click();
	await button(page, 'Show in list').click();
	await expect(page).toHaveURL(/\/repairs$/);
	await expect(panel(page)).toHaveCount(0);
	await expect(page.getByRole('status').filter({ hasText: 'selected' })).toHaveText(
		'3 of 46 repairs selected'
	);
});

test('a person without an action loads neither the button nor the bar of a selection', async ({
	page,
	start
}) => {
	const loaded: string[] = [];
	page.on('request', (request) => loaded.push(new URL(request.url()).pathname));
	const code = (name: string) => loaded.filter((path) => path.startsWith(`/assets/${name}`));
	const { settled } = await open(page, await start(fixtures(8)));
	await expect(page.getByRole('row')).toHaveCount(9);
	await settled();
	expect(code('runs-tool')).toEqual([]);
	expect(code('popover')).toEqual([]);
	await visit(page, '/repairs');
	const { start: press } = await planOnAll(page, 8);
	await press.click();
	await expect(opener(page)).toBeVisible();
	expect(code('runs-tool')).toHaveLength(1);
});

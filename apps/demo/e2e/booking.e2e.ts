import { expect, type Locator, type Page } from '@playwright/test';
import { drawn, holdTasks, manifest, open, set, standsStill, test, visit } from './demo.ts';

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 1024, height: 800 };
const DESKTOP = { width: 1440, height: 900 };

const requested = set.bookings.find(({ status }) => status === 'requested');
const PATH = `/bookings/${requested?.id}`;
const CODE = `BK-${requested?.id}`;

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const firstCode = (page: Page) => page.locator('tbody td').first();
const decline = (page: Page) => page.getByRole('button', { name: 'Decline', exact: true });
const surface = (page: Page) =>
	page.getByRole('dialog', { name: /^(Confirm|Decline|Cancel|Remove|Resend code) BK-/ });
const reason = (page: Page) => page.getByLabel('Reason');
const question = (page: Page) => page.getByRole('alertdialog');
const boxes = (page: Page) => page.locator('[data-scroll]');
const offsets = (page: Page) =>
	boxes(page).evaluateAll((nodes) => nodes.map((node) => node.scrollTop));

const scrollTo = (box: Locator, top: number) =>
	box.evaluate(
		(node, top) =>
			new Promise<void>((resolve) => {
				const before = node.scrollTop;
				node.addEventListener('scroll', () => resolve(), { once: true });
				node.scrollTo(0, top);
				if (node.scrollTop === before) resolve();
			}),
		top
	);

const holdAnswers = async (page: Page, tag: string) => {
	const { promise, resolve } = Promise.withResolvers<void>();
	await page.route('**/api/', async (route) => {
		if (route.request().postData()?.includes(`"tag":"${tag}"`)) await promise;
		await route.fallback();
	});
	return resolve;
};

const loadFrom = async (page: Page, target: Locator) => {
	const loaded = page.waitForResponse(
		(response) => response.request().postData()?.includes('"tag":"BookingRecord"') ?? false
	);
	await target.hover();
	await loaded;
};

const countFades = (page: Page) =>
	page.addInitScript(() => {
		const start = document.startViewTransition.bind(document);
		Object.assign(window, { fades: 0 });
		document.startViewTransition = (update) => {
			Object.assign(window, { fades: Reflect.get(window, 'fades') + 1 });
			return start(update);
		};
	});
const fades = (page: Page) => page.evaluate(() => Reflect.get(window, 'fades') as number);

const holdTasksFromBack = (page: Page) =>
	page.evaluate(() =>
		addEventListener('popstate', () => dispatchEvent(new Event('hold now')), {
			capture: true,
			once: true
		})
	);

const holdTasksFromLink = (page: Page) =>
	page.evaluate(() => {
		const push = history.pushState.bind(history);
		history.pushState = (...entry) => {
			history.pushState = push;
			push(...entry);
			dispatchEvent(new Event('hold now'));
		};
	});

const openDecline = async (page: Page, text = '') => {
	await expect(heading(page)).toHaveText(CODE);
	await decline(page).click();
	await expect(surface(page)).toBeVisible();
	if (text) await reason(page).fill(text);
};

test('going back returns the filter, the page and both scroll offsets', async ({ page, full }) => {
	await page.setViewportSize({ width: 1280, height: 480 });
	await open(page, full, { path: '/bookings?status=confirmed' });
	await expect(firstCode(page)).toHaveText(`BK-${manifest.B8.bookingIds[0]}`);
	await page.getByRole('button', { name: 'Go to next page' }).click();
	await expect(page).toHaveURL(/status=confirmed&page=2&/);
	await expect(firstCode(page)).not.toHaveText(`BK-${manifest.B8.bookingIds[0]}`);
	await expect(firstCode(page)).toHaveText(/^BK-/);
	const first = await firstCode(page).textContent();
	const url = page.url();
	await scrollTo(boxes(page).first(), 600);
	await scrollTo(boxes(page).last(), 600);
	const before = await offsets(page);
	expect(before[0]).toBeGreaterThan(0);
	expect(before[1]).toBe(600);

	await page.evaluate(() => {
		const seen: number[] = [];
		Object.assign(window, { seen });
		const look = () => {
			const table = document.querySelector('[data-scroll=table]');
			if (table) seen.push(table.scrollTop);
			else seen.length = 0;
			requestAnimationFrame(look);
		};
		look();
	});
	await page.locator('tbody tr').nth(14).getByRole('link').click();
	await expect(heading(page)).toHaveText(/^BK-/);
	expect((await offsets(page))[0]).toBe(0);
	await page.goBack();
	await expect(firstCode(page)).toHaveText(first ?? '');
	expect(page.url()).toBe(url);
	await expect.poll(() => offsets(page)).toEqual(before);
	await expect.poll(() => page.evaluate(() => Reflect.get(window, 'seen')[0])).toBe(600);
});

for (const { width } of [DESKTOP, PHONE])
	test(`the first picture after Back has the list at its old place at ${width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize({ width, height: 480 });
		const tasks = await holdTasks(page, undefined, { framesRun: true });
		await open(page, full, { path: '/bookings?status=confirmed' });
		const code = `BK-${manifest.B8.bookingIds[0]}`;
		await expect(firstCode(page)).toHaveText(code);
		await expect(page.getByRole('button', { name: 'Save view' })).toBeVisible();
		await scrollTo(boxes(page).last(), 400);
		await scrollTo(boxes(page).first(), 600);
		const before = await offsets(page);
		expect(Math.max(...before)).toBeGreaterThan(100);
		await firstCode(page).getByRole('link').dispatchEvent('click');
		await expect(heading(page)).toHaveText(code);
		await expect.poll(() => offsets(page)).toEqual([0]);
		await holdTasksFromBack(page);
		await page.goBack();
		await expect(firstCode(page)).toHaveText(code);
		await drawn(page);
		expect(await offsets(page)).toEqual(before);
		await scrollTo(boxes(page).last(), 200);
		await tasks.release();
		await expect(heading(page)).toBeFocused();
		expect(await offsets(page)).toEqual([before[0], 200]);
	});

for (const { width } of [DESKTOP, PHONE])
	test(`the first picture after a link has the list at its top at ${width} px`, async ({
		page,
		full
	}) => {
		await page.setViewportSize({ width, height: 480 });
		const tasks = await holdTasks(page, undefined, { framesRun: true });
		await open(page, full, { path: '/overview' });
		const confirmed = page.locator('main').getByRole('link', { name: 'Confirmed' }).first();
		await confirmed.click();
		await expect(heading(page)).toHaveText('Bookings');
		await expect(page.getByRole('button', { name: 'Save view' })).toBeVisible();
		await page.goBack();
		await expect(heading(page)).toHaveText('Dashboard');
		await scrollTo(boxes(page).first(), 400);
		expect(await offsets(page)).toEqual([400]);
		await holdTasksFromLink(page);
		await confirmed.dispatchEvent('click');
		await expect(heading(page)).toHaveText('Bookings');
		await drawn(page);
		expect(Math.max(...(await offsets(page)))).toBe(0);
		await scrollTo(boxes(page).first(), 60);
		await tasks.release();
		await expect(heading(page)).toBeFocused();
		expect((await offsets(page))[0]).toBe(60);
	});

test('Back between two pages of the list returns the offsets of each', async ({ page, full }) => {
	await page.setViewportSize({ width: 1280, height: 480 });
	await open(page, full);
	await expect(firstCode(page)).toHaveText('BK-1');
	await scrollTo(boxes(page).first(), 600);
	await scrollTo(boxes(page).last(), 400);
	const onFirstPage = await offsets(page);
	await page.getByRole('button', { name: 'Go to next page' }).click();
	await expect(firstCode(page)).toHaveText('BK-26');
	await scrollTo(boxes(page).first(), 20);
	await scrollTo(boxes(page).last(), 100);
	await page.goBack();
	await expect(firstCode(page)).toHaveText('BK-1');
	await expect.poll(() => offsets(page)).toEqual(onFirstPage);
	await page.goForward();
	await expect(firstCode(page)).toHaveText('BK-26');
	await expect.poll(() => offsets(page)).toEqual([20, 100]);
});

test('a booking removed from its page returns to the list and leaves no entry behind', async ({
	page,
	start
}) => {
	await open(page, await start({ ...set, bookings: set.bookings.slice(0, 26) }));
	const remove = async () => {
		await page.getByRole('button', { name: 'Remove', exact: true }).click();
		await page.getByRole('button', { name: 'Remove booking' }).click();
	};
	await expect(firstCode(page)).toHaveText('BK-1');
	await page.getByRole('button', { name: 'Go to next page' }).click();
	await page.getByRole('link', { name: 'BK-26' }).click();
	await remove();
	await expect(page.locator('tbody tr')).toHaveCount(25);
	await expect(page).toHaveURL(/\/bookings$/);
	await page.goBack();
	await expect(page.locator('tbody tr')).toHaveCount(25);
	await expect(page).toHaveURL(/\/bookings$/);

	await visit(page, '/bookings?status=confirmed');
	await page.getByRole('link', { name: 'BK-1', exact: true }).click();
	await remove();
	await expect(page.getByRole('link', { name: 'BK-3', exact: true })).toBeVisible();
	await expect(page).toHaveURL(/\/bookings\?status=confirmed$/);

	await visit(page, '/bookings/3');
	await remove();
	await expect(page.locator('tbody tr')).toHaveCount(23);
	await expect(page).toHaveURL(/\/bookings$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/bookings\?status=confirmed$/);
});

test('a booking loads while the pointer rests on its row and paints on the click', async ({
	page,
	full
}) => {
	await open(page, full);
	await expect(firstCode(page)).toHaveText('BK-1');
	await loadFrom(page, page.getByRole('row').nth(3));
	const answer = await holdAnswers(page, 'BookingRecord');
	await page.getByRole('row').nth(3).click();
	await expect(heading(page)).toHaveText('BK-3');
	answer();
});

test('a page change fades, and paging and reduced motion stay instant', async ({ page, full }) => {
	await countFades(page);
	await open(page, full);
	await expect(firstCode(page)).toHaveText('BK-1');
	await page.getByRole('button', { name: 'Go to next page' }).click();
	await expect(firstCode(page)).toHaveText('BK-26');
	expect(await fades(page)).toBe(0);
	await loadFrom(page, page.getByRole('link', { name: 'BK-26' }));
	await page.getByRole('link', { name: 'BK-26' }).click();
	await expect(heading(page)).toHaveText('BK-26');
	await expect(page).toHaveTitle(/^BK-26 /);
	expect(await fades(page)).toBe(1);
	await page.goBack();
	await expect(firstCode(page)).toHaveText('BK-26');
	expect(await fades(page)).toBe(2);

	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.getByRole('link', { name: 'BK-27' }).click();
	await expect(heading(page)).toHaveText('BK-27');
	expect(await fades(page)).toBe(2);
});

test('a slow page change shows the progress bar instead of the fade', async ({ page, full }) => {
	await countFades(page);
	await open(page, full);
	await expect(firstCode(page)).toHaveText('BK-1');
	const answer = await holdAnswers(page, 'BookingRecord');
	await page.getByRole('link', { name: 'BK-2', exact: true }).click();
	const bar = page.getByRole('progressbar', { name: 'Loading page' });
	await expect(bar).toBeVisible();
	await expect(firstCode(page)).toHaveText('BK-1');
	answer();
	await expect(heading(page)).toHaveText('BK-2');
	await expect(bar).toHaveCount(0);
	expect(await fades(page)).toBe(0);
});

test('a click on a row opens it, a selection does not, and Ctrl opens a new tab', async ({
	page,
	full
}) => {
	await open(page, full);
	const cell = page.getByText('Amber Studio', { exact: true }).first();
	const box = await cell.boundingBox();
	if (!box) throw new Error('the cell has no box');
	await page.mouse.move(box.x + 1, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width, box.y + box.height / 2, { steps: 5 });
	await page.mouse.up();
	expect(await page.evaluate(() => String(getSelection()))).toContain('Amber');
	await expect(page).toHaveURL(/\/bookings$/);

	await page.evaluate(() => getSelection()?.removeAllRanges());
	const tab = page
		.context()
		.waitForEvent('request', (request) => new URL(request.url()).pathname === '/bookings/1');
	await page
		.getByRole('row')
		.nth(1)
		.getByText('Amber Studio', { exact: true })
		.click({ modifiers: ['Control'] });
	expect((await tab).isNavigationRequest()).toBe(true);
	await expect(page).toHaveURL(/\/bookings$/);
	await page.getByRole('row').nth(1).getByText('Amber Studio', { exact: true }).click();
	await expect(page).toHaveURL(/\/bookings\/1$/);
});

test('the focus moves into the shape and returns to its button', async ({ page, full }) => {
	await open(page, full, { path: PATH });
	await expect(heading(page)).toHaveText(CODE);
	const confirm = page.getByRole('button', { name: 'Confirm', exact: true });
	for (const viewport of [DESKTOP, TABLET, PHONE]) {
		await page.setViewportSize(viewport);
		await confirm.click();
		await expect(surface(page).locator(':focus')).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(surface(page)).toHaveCount(0);
		await expect(confirm).toBeFocused();

		await decline(page).click();
		await expect(reason(page)).toBeFocused();
		await surface(page).getByRole('button', { name: 'Cancel' }).click();
		await expect(surface(page)).toHaveCount(0);
		await expect(decline(page)).toBeFocused();
	}

	await page.setViewportSize(DESKTOP);
	await page.getByRole('link', { name: 'Bookings' }).first().click();
	const menu = page.getByRole('button', { name: `Actions for ${CODE}` });
	await menu.click();
	await page.getByRole('menuitem', { name: 'Confirm' }).click();
	await expect(surface(page).locator(':focus')).toHaveCount(1);
	await surface(page).getByRole('button', { name: 'Cancel' }).click();
	await expect(menu).toBeFocused();
});

const swipeDown = async (page: Page, sheet: Locator) => {
	await expect(sheet).toBeInViewport({ ratio: 1 });
	const box = await sheet.boundingBox();
	if (!box) throw new Error('the sheet has no box');
	const finger = await page.context().newCDPSession(page);
	const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', share: number) =>
		finger.send('Input.dispatchTouchEvent', {
			type,
			touchPoints:
				type === 'touchEnd'
					? []
					: [{ x: box.x + box.width / 2, y: box.y + 10 + box.height * share }]
		});
	await touch('touchStart', 0);
	for (const share of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) await touch('touchMove', share);
	await touch('touchEnd', 0.8);
	await finger.detach();
};

const CLOSINGS: ReadonlyArray<{
	readonly way: string;
	readonly viewport: typeof PHONE;
	readonly close: (page: Page) => Promise<void>;
}> = [
	{ way: 'Escape', viewport: DESKTOP, close: (page) => page.keyboard.press('Escape') },
	{ way: 'a click beside it', viewport: TABLET, close: (page) => page.mouse.click(200, 400) },
	{
		way: 'its button',
		viewport: DESKTOP,
		close: (page) => surface(page).getByRole('button', { name: 'Cancel' }).click()
	},
	{ way: 'a swipe', viewport: PHONE, close: (page) => swipeDown(page, surface(page)) },
	{ way: 'a tap beside it', viewport: PHONE, close: (page) => page.mouse.click(200, 40) }
];

for (const { way, viewport, close } of CLOSINGS)
	test(`closing Decline by ${way} asks with typed text and closes at once without`, async ({
		page,
		full,
		browserName
	}) => {
		test.skip(
			way === 'a swipe' && browserName !== 'chromium',
			'Only Chromium has newCDPSession, which moves a finger'
		);
		await page.setViewportSize(viewport);
		await open(page, full, { path: PATH });
		await openDecline(page);
		await close(page);
		await expect(surface(page)).toHaveCount(0);
		await expect(question(page)).toHaveCount(0);

		await openDecline(page);
		await expect(reason(page)).toBeFocused();
		await page.keyboard.type('The heating is broken.');
		await close(page);
		await expect(question(page)).toBeVisible();
		await page.getByRole('button', { name: 'Keep editing' }).click();
		await expect(question(page)).toHaveCount(0);
		await expect(reason(page)).toHaveValue('The heating is broken.');
		await expect(surface(page)).toBeInViewport({ ratio: 1 });

		await close(page);
		await page.getByRole('button', { name: 'Discard' }).click();
		await expect(surface(page)).toHaveCount(0);
		await openDecline(page);
		await expect(reason(page)).toHaveValue('');
	});

test('a change of the window keeps the typed text in every shape', async ({ page, full }) => {
	await page.setViewportSize(DESKTOP);
	await open(page, full, { path: PATH });
	await openDecline(page, 'The heating');
	const slot = (name: string) => page.locator(`[data-slot=${name}]`).filter({ has: reason(page) });
	await expect(slot('dialog-content')).toHaveAttribute('data-shape', 'docked');
	for (const [viewport, name] of [
		[PHONE, 'drawer-content'],
		[TABLET, 'dialog-content'],
		[PHONE, 'drawer-content'],
		[DESKTOP, 'dialog-content']
	] as const) {
		await page.setViewportSize(viewport);
		await expect(slot(name)).toBeVisible();
		await expect(reason(page)).toHaveValue('The heating');
	}
	await reason(page).pressSequentially(' is broken');
	await expect(reason(page)).toHaveValue('The heating is broken');
});

test('the docked panel leaves the fields in place and usable', async ({ page, full }) => {
	await open(page, full, { path: PATH });
	await expect(heading(page)).toHaveText(CODE);
	const fields = page.locator('dl');
	const before = await fields.boundingBox();
	await openDecline(page, 'The heating');
	expect(await fields.boundingBox()).toEqual(before);
	await standsStill(page);
	await page.getByText(requested?.reason ?? '', { exact: true }).click({ clickCount: 3 });
	const selected = await page.evaluate(() => String(getSelection()?.getRangeAt(0)));
	expect(selected.trim()).toBe(requested?.reason);
	await expect(question(page)).toHaveCount(0);
	await expect(surface(page)).toBeVisible();
});

test('the bottom sheet stays under 80% of the height and scrolls its input alone', async ({
	page,
	full
}) => {
	await page.setViewportSize({ width: 390, height: 500 });
	await open(page, full, { path: PATH });
	await openDecline(page, 'A long reason. '.repeat(60));
	const sheet = page.locator('[data-slot=drawer-content]');
	await expect
		.poll(async () => (await sheet.boundingBox())?.height ?? 999)
		.toBeLessThanOrEqual(400);
	await expect(surface(page).getByRole('heading')).toBeInViewport({ ratio: 1 });
	await expect(page.getByRole('button', { name: 'Decline booking' })).toBeInViewport({ ratio: 1 });
	expect(await reason(page).evaluate((node) => getComputedStyle(node).fontSize)).toBe('16px');
});

test('a phone keeps two actions of a booking in one row and has the others in the menu', async ({
	page,
	start
}) => {
	const confirmed = set.bookings.find(({ status }) => status === 'confirmed');
	const demo = await start(set);
	await page.setViewportSize(DESKTOP);
	await open(page, demo, { path: `/bookings/${confirmed?.id}` });
	const actions = page.getByRole('group', { name: 'Actions' });
	const resend = actions.getByRole('button', { name: 'Resend code' });
	await expect(resend).toBeVisible();
	await expect(actions.getByRole('button', { name: 'More actions' })).toBeHidden();
	await page.setViewportSize(PHONE);
	await expect(resend).toBeHidden();
	const tops = await actions
		.getByRole('button')
		.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
	expect(tops).toHaveLength(3);
	expect(new Set(tops).size).toBe(1);
	await actions.getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: 'Resend code' }).click();
	await expect(surface(page)).toBeVisible();
});

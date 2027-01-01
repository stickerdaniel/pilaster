import { expect, type Page, type Route } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { plainSecret } from '#repo/core/internal';
import {
	firstFocus,
	holdBack,
	open,
	openBoard,
	returnToTab,
	set,
	stopClock,
	tabTo,
	test,
	three,
	type Demo
} from './demo.ts';

test('the way back to a day whose secret is needed says which one to enter', async ({ page }) => {
	await openBoard(page, '/mailboxes/info', 'e2e/mailboxes.html');
	await page
		.getByRole('button', { name: /^Go back to this/ })
		.first()
		.click();
	const dialog = page.getByRole('dialog', { name: /^Go back to / });
	await expect(dialog.getByText('Door code will stay as it is today.')).toBeVisible();
	await dialog.getByRole('button', { name: /^Bring back/ }).click();
	await expect(dialog.getByRole('alert')).toContainText('Enter a door code.');
	expect(await page.evaluate(() => window.post.door())).toBe('key');
});

const DISPLAYS = '7';
const PAGE = `/accounts/${DISPLAYS}`;
const RECEPTION = '10';
const VALUE = set.accounts.find(({ id }) => id === DISPLAYS)?.password ?? '';
const LONG = `${'Quagmire-bramble-'.repeat(11)}end`;
const TYPED = 'Quagmire typed word';
const MARKERS = [VALUE, LONG, TYPED];
const sealed = (value: string) => plainSecret('Account', DISPLAYS, value);

const row = (page: Page, title = 'Password') =>
	page.locator(`xpath=//dt[normalize-space()="${title}"]/following-sibling::dd`);
const show = (page: Page) => row(page).getByRole('button', { name: 'Show Password' });
const hide = (page: Page) => row(page).getByRole('button', { name: 'Hide Password' });
const copy = (page: Page) => row(page).getByRole('button', { name: /^(Copy|Copied) Password$/ });
const openings = (page: Page) =>
	page.getByRole('region', { name: /^History/ }).getByText('Password: Opened');
const asked = ({ traffic }: Demo) =>
	traffic.filter(({ asked }) => asked.includes('"tag":"AccountSecret"')).length;

const watchDrawn = (page: Page) =>
	page.addInitScript((values) => {
		const drawn: string[] = [];
		Object.assign(window, { drawn });
		const look = () => {
			const text = document.documentElement.textContent ?? '';
			drawn.push(...values.filter((value) => text.includes(value)));
		};
		new MutationObserver(look).observe(document, {
			subtree: true,
			childList: true,
			characterData: true
		});
	}, MARKERS);
const wasDrawn = (page: Page) =>
	page.evaluate(() => (window as unknown as { drawn: readonly string[] }).drawn.length > 0);

const heardIn = (page: Page) => {
	const heard: string[] = [];
	page.on('console', (message) => heard.push(message.text()));
	page.on('request', (request) => heard.push(request.url()));
	page.on('framenavigated', (frame) => heard.push(frame.url()));
	return heard;
};
const keptIn = async (page: Page, heard: readonly string[]) => {
	const kept = await page.evaluate(() =>
		JSON.stringify([
			location.href,
			document.title,
			history.state,
			{ ...localStorage },
			{ ...sessionStorage },
			performance.getEntries().map(({ name }) => name)
		])
	);
	return MARKERS.filter((value) => [kept, ...heard].some((text) => text.includes(value)));
};

const pasted = async (page: Page) => {
	await page.evaluate(() => {
		const place = document.createElement('textarea');
		place.id = 'pasted';
		document.body.append(place);
		place.focus();
	});
	await page.keyboard.press('ControlOrMeta+v');
	const text = await page.locator('#pasted').inputValue();
	await page.evaluate(() => document.querySelector('#pasted')?.remove());
	return text;
};

test.describe('an account', () => {
	test.beforeEach(async ({ context, browserName }) => {
		if (browserName === 'chromium') await context.grantPermissions(['clipboard-write']);
	});

	test('Show puts the value in its row for thirty seconds, and the button keeps the focus', async ({
		page,
		start
	}) => {
		const heard = heardIn(page);
		await open(page, await start(three), { path: PAGE });
		await expect(show(page)).toBeVisible();
		await expect(openings(page)).toHaveCount(0);
		const updated = await row(page, 'Updated').textContent();
		await stopClock(page);
		await show(page).focus();
		await page.keyboard.press('Enter');
		await expect(row(page)).toContainText(VALUE);
		await expect(hide(page)).toBeFocused();
		await expect(row(page)).toContainText('30 s left');
		await page.clock.runFor(29_000);
		await expect(row(page)).toContainText('1 s left');
		await expect(row(page)).toContainText(VALUE);
		await page.clock.runFor(1000);
		await expect(row(page)).not.toContainText(VALUE);
		await expect(row(page)).toContainText('Set');
		await expect(show(page)).toBeFocused();
		await expect(openings(page)).toHaveCount(1);
		expect(await row(page, 'Updated').textContent()).toBe(updated);
		expect(await keptIn(page, heard)).toEqual([]);
	});

	test('the keyboard alone opens, hides and copies, and a screen reader hears the value once', async ({
		page,
		start
	}) => {
		const demo = await start(three);
		await open(page, demo, { path: PAGE });
		await tabTo(show(page));
		await page.keyboard.press('Space');
		await expect(hide(page)).toBeFocused();
		await expect(page.getByText(VALUE, { exact: true })).toHaveCount(1);
		const spoken = row(page).locator('[aria-live], [role=status], [role=alert]');
		await expect(spoken.filter({ hasText: VALUE })).toHaveCount(1);
		await expect(spoken.filter({ hasText: 's left' })).toHaveCount(0);
		await page.keyboard.press('Tab');
		await expect(copy(page)).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(copy(page)).toContainText('Copied');
		await expect(copy(page)).toBeFocused();
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('Enter');
		await expect(row(page)).not.toContainText(VALUE);
		await expect(show(page)).toBeFocused();
		expect(await pasted(page)).toBe(VALUE);
		expect(asked(demo)).toBe(1);
		await expect(openings(page)).toHaveCount(1);
	});

	for (const [name, button] of [
		['Show', show],
		['Copy', copy]
	] as const)
		test(`a held Enter on ${name} opens the value once`, async ({ page, start }) => {
			const demo = await start(three);
			await open(page, demo, { path: PAGE });
			await button(page).focus();
			for (let count = 0; count < 20; count += 1) {
				await page.keyboard.down('Enter');
				await page.waitForTimeout(50);
			}
			await page.keyboard.up('Enter');
			await expect(openings(page)).toHaveCount(1);
			if (name === 'Show') await expect(row(page)).toContainText(VALUE);
			else expect(await pasted(page)).toBe(VALUE);
			expect(asked(demo)).toBe(1);
		});

	test('Copy on a closed value fills the clipboard and never draws it', async ({ page, start }) => {
		const heard = heardIn(page);
		await watchDrawn(page);
		await open(page, await start(three), { path: PAGE });
		await copy(page).click();
		await expect(copy(page)).toContainText('Copied');
		await expect(copy(page)).toBeFocused();
		await expect(openings(page)).toHaveCount(1);
		await expect(copy(page)).toContainText('Copy');
		expect(await wasDrawn(page)).toBe(false);
		expect(await keptIn(page, heard)).toEqual([]);
		expect(await pasted(page)).toBe(VALUE);
	});

	test('Copy begins to write inside the press, before the server answers', async ({
		page,
		start
	}) => {
		await open(page, await start(three), { path: PAGE });
		const { held, release } = await holdBack(page, 'AccountSecret');
		const writes = await page.evaluateHandle(() => {
			const begun: string[] = [];
			const { clipboard } = navigator;
			const write = clipboard.write.bind(clipboard);
			clipboard.write = (items) => {
				begun.push(...items.flatMap(({ types }) => types));
				return write(items);
			};
			return begun;
		});
		await copy(page).click();
		await expect.poll(() => held.length).toBe(1);
		expect(await writes.jsonValue()).toEqual(['text/plain']);
		await expect(copy(page)).not.toContainText('Copied');
		release();
		await expect(copy(page)).toContainText('Copied');
		expect(await pasted(page)).toBe(VALUE);
	});

	for (const [name, later, expected] of [
		['the ID', async (page: Page) => row(page, 'ID').getByRole('button').click(), DISPLAYS],
		[
			'Ctrl C',
			async (page: Page) => {
				await row(page, 'Username').getByText('@').selectText();
				await page.keyboard.press('ControlOrMeta+c');
			},
			set.accounts.find(({ id }) => id === DISPLAYS)?.username ?? ''
		]
	] as const)
		test(`a password that arrives after a copy of ${name} leaves the clipboard alone`, async ({
			page,
			start
		}) => {
			await open(page, await start(three), { path: PAGE });
			const { held, release } = await holdBack(page, 'AccountSecret');
			await copy(page).click();
			await expect.poll(() => held.length).toBe(1);
			await later(page);
			await expect(copy(page)).not.toHaveAttribute('aria-busy', 'true');
			await expect(copy(page)).toHaveText('Copy Password');
			release();
			await page.waitForTimeout(500);
			await expect(row(page).getByRole('alert')).toHaveCount(0);
			expect(await pasted(page)).toBe(expected);
			await copy(page).click();
			await expect.poll(() => pasted(page)).toBe(VALUE);
		});

	test('a late answer of the clipboard leaves a later Show alone', async ({ page, start }) => {
		await page.addInitScript(() => {
			const { clipboard } = navigator;
			const write = clipboard.write.bind(clipboard);
			const gate = Promise.withResolvers<void>();
			Object.assign(window, { letWrite: gate.resolve });
			clipboard.write = async (items) => {
				await write(items);
				await gate.promise;
			};
		});
		await open(page, await start(three), { path: PAGE });
		await show(page).click();
		await expect(row(page)).toContainText(VALUE);
		const { held, release } = await holdBack(page, 'AccountSecret');
		await copy(page).click();
		await hide(page).click();
		await show(page).click();
		await expect.poll(() => held.length).toBe(1);
		await page.evaluate(() => (Reflect.get(window, 'letWrite') as () => void)());
		await page.waitForTimeout(200);
		await expect(show(page)).toHaveAttribute('aria-busy', 'true');
		release();
		await expect(row(page)).toContainText(VALUE);
	});

	test('a value is gone after another page and the way back, and stands in no store', async ({
		page,
		start
	}) => {
		const heard = heardIn(page);
		const demo = await start(three);
		await open(page, demo, { path: PAGE });
		await show(page).click();
		await expect(row(page)).toContainText(VALUE);
		await page.getByRole('link', { name: 'Locations', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
		expect(await keptIn(page, heard)).toEqual([]);
		await watchDrawn(page);
		await page.goBack();
		await expect(show(page)).toBeVisible();
		await expect(row(page)).not.toContainText(VALUE);
		expect(await keptIn(page, heard)).toEqual([]);
		await show(page).click();
		await expect(row(page)).toContainText(VALUE);
		await page.reload();
		await expect(show(page)).toBeVisible();
		expect(await wasDrawn(page)).toBe(false);
		expect(await keptIn(page, heard)).toEqual([]);
		expect(asked(demo)).toBe(2);
	});

	test('the value leaves before the browser keeps the page', async ({ page, start }) => {
		await open(page, await start(three), { path: PAGE });
		await show(page).click();
		await expect(row(page)).toContainText(VALUE);
		const left = await page.evaluate(() => {
			dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
			return document.documentElement.outerHTML;
		});
		expect(left).not.toContain(VALUE);
		await page.evaluate(() =>
			dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
		);
		await expect(show(page)).toBeVisible();
		await expect(row(page)).toContainText('Set');
	});

	test('a password that somebody else changes closes the open one', async ({ page, start }) => {
		const demo = await start(three);
		await open(page, demo, { path: PAGE });
		await show(page).click();
		await expect(row(page)).toContainText(VALUE);
		await Effect.runPromise(
			demo.client.UpdateAccount({
				id: DISPLAYS,
				revision: 1,
				changes: { password: sealed(LONG) }
			})
		);
		await expect(show(page)).toBeVisible({ timeout: 10_000 });
		await expect(row(page)).not.toContainText(VALUE);
	});

	test('an open value and a typed one are hidden as soon as the session has ended', async ({
		page,
		start
	}) => {
		const demo = await start(three);
		const ended = page.getByRole('alertdialog', { name: 'Your session has ended' });
		const signInAgain = async () => {
			await ended.getByRole('button', { name: /^Sign in as/ }).click();
			await expect(ended).toHaveCount(0);
		};
		await open(page, demo, { path: PAGE });
		await show(page).click();
		await expect(row(page)).toContainText(VALUE);
		await Effect.runPromise(demo.endSessionsOf('1'));
		await returnToTab(page);
		await expect(ended).toBeVisible();
		await expect(row(page)).not.toContainText(VALUE, { timeout: 2000 });
		await signInAgain();
		await expect(row(page)).toContainText('Set');
		await expect(openings(page)).toHaveCount(1);

		const { held, release } = await holdBack(page, 'AccountSecret');
		await show(page).click();
		await expect.poll(() => held.length).toBe(1);
		await Effect.runPromise(demo.endSessionsOf('1'));
		release();
		await expect(ended).toBeVisible();
		await expect(row(page)).not.toContainText(VALUE);
		await signInAgain();
		await expect(row(page)).toContainText(VALUE);
		await expect(openings(page)).toHaveCount(2);

		await page.getByRole('button', { name: 'Edit', exact: true }).click();
		const password = page.getByRole('dialog', { name: /^Edit/ }).getByLabel('Password (optional)');
		await password.fill(TYPED);
		await page.getByRole('button', { name: 'Show what you typed' }).click();
		await expect(password).toHaveAttribute('type', 'text');
		await Effect.runPromise(demo.endSessionsOf('1'));
		await returnToTab(page);
		await expect(ended).toBeVisible();
		await expect(password).toHaveAttribute('type', 'password', { timeout: 2000 });
		await signInAgain();
		await expect(password).toHaveValue(TYPED);
	});

	test('a cut connection and a lost key each say so in the row, and Show works again', async ({
		page,
		start
	}) => {
		const demo = await start(three);
		await open(page, demo, { path: PAGE });
		const cut = async (route: Route) =>
			(route.request().postData() ?? '').includes('"tag":"AccountSecret"')
				? route.abort()
				: route.fallback();
		await page.route('**/api/', cut);
		await show(page).click();
		await expect(row(page).getByRole('alert')).toHaveText('The connection was lost. Try again.');
		await expect(show(page)).toBeFocused();
		await copy(page).click();
		await expect(row(page).getByRole('alert')).toHaveText('The connection was lost. Try again.');
		await page.unroute('**/api/', cut);
		await show(page).click();
		await expect(row(page)).toContainText(VALUE);
		await expect(row(page).getByRole('alert')).toHaveCount(0);
		await hide(page).click();
		await Effect.runPromise(demo.loseKeyOf(`Account/${DISPLAYS}`));
		await show(page).click();
		await expect(row(page).getByRole('alert')).toContainText('The key of this value is gone');
		await expect(show(page)).toBeEnabled();
	});

	test('a person who has lost the right reads so in the row', async ({ page, start }) => {
		await open(page, await start(three), { path: PAGE });
		await page.route('**/api/', async (route) => {
			if (!(route.request().postData() ?? '').includes('"tag":"AccountSecret"'))
				return route.fallback();
			const response = await route.fetch();
			const body = (await response.text()).replace(
				/"exit":\{"_tag":"Success".*\}\}/s,
				'"exit":{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"NotAllowed"}}]}}'
			);
			return route.fulfill({ response, body });
		});
		await show(page).click();
		await expect(row(page).getByRole('alert')).toHaveText(
			'You do not have the right to open this.'
		);
		await expect(show(page)).toBeFocused();
	});

	test('a person without the right sees only whether one is set', async ({ page, start }) => {
		await open(page, await start(three), { path: PAGE, person: RECEPTION });
		await expect(row(page)).toHaveText('Set');
		await expect(row(page, 'Recovery code')).toHaveText('Empty');
		await expect(row(page).getByRole('button')).toHaveCount(0);
	});

	test('a server without its key says so on the page and in the form', async ({ page, start }) => {
		await open(page, await start(three), { path: '/locations' });
		await page.route('**/api/', async (route) => {
			if (!/"tag":"AccountDetails"/.test(route.request().postData() ?? '')) return route.fallback();
			const response = await route.fetch();
			const body = (await response.text()).replaceAll('"closed":false', '"closed":true');
			return route.fulfill({ response, body });
		});
		await page.getByRole('link', { name: 'Accounts', exact: true }).click();
		await page.getByRole('link', { name: 'Door displays' }).click();
		await expect(row(page)).toHaveText('SetThe server lacks its key, so nobody can open this.');
		await expect(row(page).getByRole('button')).toHaveCount(0);
		await page.setViewportSize({ width: 390, height: 844 });
		expect(await row(page).locator('svg').boundingBox()).toMatchObject({ width: 16, height: 16 });
		await page.getByRole('button', { name: 'Edit', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: /^Edit/ });
		await expect(
			dialog.getByText(
				'The server lacks its key, so nobody can change this. The other fields will save.'
			)
		).toHaveCount(2);
		await dialog.getByLabel('Note').fill('Shows the next two bookings.');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await expect(dialog).toBeHidden();
		await expect(row(page, 'Note')).toHaveText('Shows the next two bookings.');
	});

	test('a long value wraps in its row on a phone', async ({ page, start }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const demo = await start(three);
		await Effect.runPromise(
			demo.client.UpdateAccount({
				id: DISPLAYS,
				revision: 1,
				changes: { password: sealed(LONG) }
			})
		);
		await open(page, demo, { path: PAGE });
		await show(page).click();
		const value = row(page).getByText(LONG, { exact: true });
		await expect(value).toBeVisible();
		const [whole, buttons] = [await value.boundingBox(), await hide(page).boundingBox()];
		expect(whole!.x + whole!.width).toBeLessThanOrEqual(390);
		expect(whole!.height).toBeGreaterThan(40);
		expect(buttons!.y).toBeGreaterThanOrEqual(whole!.y + whole!.height);
		expect(buttons!.height).toBeGreaterThanOrEqual(40);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
	});

	test('the form keeps, replaces and removes a secret, and a typed one stands in no store', async ({
		page,
		start
	}) => {
		const heard = heardIn(page);
		const demo = await start(three);
		await open(page, demo, { path: `${PAGE}/edit` });
		const dialog = page.getByRole('dialog', { name: /^Edit/ });
		const password = dialog.getByLabel('Password (optional)');
		await firstFocus(page);
		await expect(password).toHaveValue('');
		await expect(dialog.getByText('Leave empty to keep it.')).toHaveCount(1);
		await dialog.getByRole('button', { name: 'Remove the password' }).click();
		await expect(dialog.getByText('Will be removed when you save.')).toBeVisible();
		await expect(password).toHaveAccessibleDescription('Will be removed when you save.');
		await expect(password).toHaveValue('Set');
		await expect(password).toHaveCSS('text-decoration-line', 'line-through');
		await dialog.getByRole('button', { name: 'Undo the removal of the password' }).click();
		await password.fill(TYPED);
		await expect(dialog.getByText('Will replace the old one when you save.')).toBeVisible();
		await expect(password).toHaveAttribute('type', 'password');
		await dialog.getByRole('button', { name: 'Show what you typed' }).click();
		await expect(password).toHaveAttribute('type', 'text');
		expect(await keptIn(page, heard)).toEqual([]);
		await dialog.getByRole('button', { name: 'Save' }).click();
		await expect(dialog).toBeHidden();
		expect(await keptIn(page, heard)).toEqual([]);
		await show(page).click();
		await expect(row(page)).toContainText(TYPED);
		await page.getByRole('link', { name: 'Locations', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
		expect(await keptIn(page, heard)).toEqual([]);
		await page.goBack();
		await expect(show(page)).toBeVisible();
		expect(await keptIn(page, heard)).toEqual([]);
	});
});

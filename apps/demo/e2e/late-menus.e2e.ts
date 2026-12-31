import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import { expect, type Locator, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import { account, drawn, open, sendAtOnce, set, tabTo, test, type Demo } from './demo.ts';
import { openHouse } from './house-menu.ts';

const requested = set.bookings.find(({ status }) => status === 'requested')!;
const confirmed = set.bookings.find(({ status }) => status === 'confirmed')!;
const fixtures = { ...set, bookings: [requested, confirmed] };

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const rowMenu = (page: Page) => button(page, `Actions for BK-${confirmed.id}`);
const entries = (page: Page) => page.getByRole('menuitem').filter({ visible: true });
const enabled = (page: Page) =>
	page.locator('[role=menuitem]:not([aria-disabled=true])').filter({ visible: true });

const holdsMenus = async (url: string) => {
	const { pathname } = new URL(url);
	if (!/^\/assets\/.*\.js$/.test(pathname)) return false;
	return (await readFile(join(DIST, pathname), 'utf8')).includes('data-menu-popup');
};

const scriptsOf = (page: Page) => {
	const urls: string[] = [];
	page.on('request', (request) => urls.push(request.url()));
	return async () => (await Promise.all(urls.map(holdsMenus))).filter(Boolean).length;
};

const holdMenus = async (page: Page, fails = false) => {
	const gate = Promise.withResolvers<void>();
	let isBroken = fails;
	await page.route('**/assets/*.js', async (route) => {
		if (!(await holdsMenus(route.request().url()))) return route.fallback();
		if (isBroken) return route.abort();
		await gate.promise;
		return route.fallback();
	});
	return {
		release: () => gate.resolve(),
		repair: () => {
			isBroken = false;
		}
	};
};

const keepView = ({ clientOf }: Demo) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.flatMap(clientOf('1'), (client) =>
				client.PilasterArrange({
					id: '1',
					changes: [
						{
							_tag: 'KeepView',
							view: {
								id: 'public',
								name: 'Public',
								resource: 'Repairs',
								search: '',
								filters: { internal: [false] },
								sort: null
							}
						}
					]
				})
			)
		)
	);

interface Place {
	readonly what: string;
	readonly widths: readonly number[];
	readonly start: (page: Page, demo: Demo) => Promise<unknown>;
	readonly from: (page: Page) => Locator;
}

const PLACES: readonly Place[] = [
	{
		what: 'the menu of the account',
		widths: [1440],
		start: (page, demo) => open(page, demo),
		from: account
	},
	{
		what: 'the menu of a row',
		widths: [1440, 390],
		start: (page, demo) => open(page, demo),
		from: rowMenu
	},
	{
		what: 'the menu of a page',
		widths: [800, 390],
		start: (page, demo) => open(page, demo, { path: `/bookings/${requested.id}` }),
		from: (page) => button(page, 'More actions')
	},
	{
		what: 'the menu of a view',
		widths: [1440],
		start: async (page, demo) => {
			await keepView(demo);
			await open(page, demo, { path: '/repairs?internal=false&saved_view=public' });
		},
		from: (page) => button(page, 'View "Public"')
	},
	{
		what: 'the button "Lenses"',
		widths: [1440, 390],
		start: async (page) => {
			await page.addInitScript(() => localStorage.setItem('house-outside', 'Repairs'));
			await openHouse(page, '/repairs');
		},
		from: (page) => button(page, 'Lenses, 3 waiting')
	}
];

const PRESSES = [
	['a click', undefined, (from: Locator) => from.click()],
	['Enter', 'first', (from: Locator) => from.press('Enter')],
	['Space', 'first', (from: Locator) => from.press('Space')],
	['the arrow down', 'first', (from: Locator) => from.press('ArrowDown')],
	['the arrow up', 'last', (from: Locator) => from.press('ArrowUp')]
] as const;

for (const { what, widths, start, from } of PLACES)
	for (const [name, marked, press] of PRESSES)
		test(`${name} ahead of its code opens ${what} once the code is there`, async ({
			page,
			start: serve
		}) => {
			await page.setViewportSize({ width: widths[0] ?? 1440, height: 900 });
			const loadedMenus = scriptsOf(page);
			await start(page, await serve(fixtures));
			const trigger = from(page);
			await expect(trigger).toBeVisible();
			await drawn(page);
			expect(await loadedMenus()).toBe(0);
			const { release } = await holdMenus(page);
			await press(trigger);
			await expect(trigger).toHaveAttribute('aria-expanded', 'true');
			await expect(trigger).toHaveAttribute('aria-busy', 'true');
			await expect(entries(page)).toHaveCount(0);
			release();
			await expect(entries(page).first()).toBeVisible();
			if (marked) await expect(enabled(page)[marked]()).toBeFocused();
			else await expect(page.locator('[data-highlighted]')).toHaveCount(0);
			await page.keyboard.press('Escape');
			await expect(entries(page)).toHaveCount(0);
			await expect(trigger).toBeFocused();
			await expect(trigger).toHaveAttribute('aria-expanded', 'false');
		});

test('letters and Enter ahead of the code pick the entry they name', async ({
	page,
	start: serve
}) => {
	const { release } = await holdMenus(page);
	await open(page, await serve(fixtures));
	await rowMenu(page).press('Enter');
	await page.keyboard.type('ed');
	await page.keyboard.press('Enter');
	release();
	await expect(page.getByRole('dialog', { name: /^Edit/ })).toBeVisible();
	await expect(entries(page)).toHaveCount(0);
});

test('the arrow keys ahead of the code move the mark, and Space picks the entry there', async ({
	page,
	start: serve
}) => {
	const { release } = await holdMenus(page);
	await open(page, await serve(fixtures));
	await rowMenu(page).press('Enter');
	for (let times = 0; times < 3; times += 1) await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Space');
	release();
	await expect(page.getByRole('dialog', { name: /^Edit/ })).toBeVisible();
	await expect(entries(page)).toHaveCount(0);
});

test('Enter ahead of the code follows a link in the menu', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('house-outside', 'Repairs'));
	await openHouse(page, '/repairs');
	const { release } = await holdMenus(page);
	await button(page, 'Lenses, 3 waiting').press('Enter');
	await page.keyboard.press('Enter');
	release();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Due this week');
});

test('Enter that a person holds down opens the menu and picks nothing', async ({
	page,
	start: serve
}) => {
	const { release } = await holdMenus(page);
	await open(page, await serve(fixtures));
	await rowMenu(page).focus();
	for (let times = 0; times < 4; times += 1) await page.keyboard.down('Enter');
	await page.keyboard.up('Enter');
	release();
	await expect(enabled(page).first()).toBeFocused();
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Escape ahead of the code takes the press back', async ({ page, start: serve }) => {
	const { release } = await holdMenus(page);
	await open(page, await serve(fixtures));
	await rowMenu(page).press('Enter');
	await page.keyboard.press('Escape');
	await expect(rowMenu(page)).toHaveAttribute('aria-expanded', 'false');
	release();
	await expect(rowMenu(page)).toHaveAttribute('data-slot', 'button');
	await expect(entries(page)).toHaveCount(0);
	await expect(rowMenu(page)).toBeFocused();
});

test('a person hears that the menu did not arrive and tries again', async ({
	page,
	start: serve,
	browserName
}) => {
	const { release, repair } = await holdMenus(page, true);
	release();
	await open(page, await serve(fixtures));
	const message = page.getByText('The menu did not arrive. Reload the page to try again.');
	await rowMenu(page).focus();
	const before = await rowMenu(page).boundingBox();
	await expect(message).toHaveCount(0);
	await rowMenu(page).press('Enter');
	await expect(message).toHaveRole('alert');
	await expect(message).toBeInViewport({ ratio: 1 });
	expect(await rowMenu(page).boundingBox()).toEqual(before);
	repair();
	if (browserName === 'webkit') await page.reload();
	await rowMenu(page).press('Enter');
	await expect(enabled(page).first()).toBeFocused();
	await expect(message).toHaveCount(0);
});

const withoutQuotes = { ...fixtures, quotes: [] };
const firstRepair = (page: Page) => page.locator('tbody td a[href^="/repairs/"]').first();
const firstRepairMenu = (page: Page) =>
	page
		.locator('tbody tr')
		.first()
		.getByRole('button', { name: /^Actions for / });
const messages = (page: Page) => page.locator('[data-slot=toast]:not([data-ending-style])');

test('the keys take back an archive that a person picked ahead of the code', async ({
	page,
	start: serve
}) => {
	const { settled } = await open(page, await serve(withoutQuotes), { path: '/repairs' });
	await settled();
	const name = (await firstRepair(page).textContent()) ?? '';
	const { release } = await holdMenus(page);
	await sendAtOnce(page, 'ArchiveRepair', async () => {
		await firstRepairMenu(page).press('Enter');
		await page.keyboard.type('arch');
		await page.keyboard.press('Enter');
		release();
	});
	await expect(messages(page)).toContainText('archived');
	await expect(button(page, 'Undo')).toBeVisible();
	await expect(firstRepair(page)).not.toHaveText(name);
	await page.keyboard.press('ControlOrMeta+z');
	await expect(messages(page)).toContainText(`${name} is restored`);
	await expect(firstRepair(page)).toHaveText(name);
	await firstRepairMenu(page).press('Enter');
	await expect(enabled(page).first()).toBeFocused();
});

const opensLate = async (page: Page) => {
	const held = await page.evaluateHandle(() => {
		const { promise, resolve } = Promise.withResolvers<HTMLElement>();
		const hold = (event: MouseEvent) => {
			const { target } = event;
			if (event.isTrusted || !(target instanceof HTMLElement) || target.ariaHasPopup !== 'menu')
				return;
			window.removeEventListener('click', hold, true);
			event.stopImmediatePropagation();
			resolve(target);
		};
		window.addEventListener('click', hold, true);
		return { trigger: promise };
	});
	return { opens: () => held.evaluate(async ({ trigger }) => (await trigger).click()) };
};

const focusesLate = (page: Page) =>
	page.evaluate(() => {
		const focus = HTMLElement.prototype.focus;
		HTMLElement.prototype.focus = function (options) {
			const moves = [this, document.activeElement].every((each) => each?.role === 'menuitem');
			if (moves) setTimeout(() => this.isConnected && focus.call(this, options), 500);
			else focus.call(this, options);
		};
	});

test('the keys of a person reach a menu that opens late', async ({ page, start: serve }) => {
	const { settled } = await open(page, await serve(withoutQuotes), { path: '/repairs' });
	await settled();
	const name = (await firstRepair(page).textContent()) ?? '';
	const { release } = await holdMenus(page);
	const { opens } = await opensLate(page);
	await sendAtOnce(page, 'ArchiveRepair', async () => {
		await firstRepairMenu(page).press('Enter');
		await page.keyboard.type('ar');
		release();
		await expect(firstRepairMenu(page)).toHaveAttribute('data-slot', 'button');
		await page.keyboard.type('ch');
		await page.keyboard.press('Enter');
		await opens();
	});
	await expect(messages(page)).toContainText('archived');
	await expect(firstRepair(page)).not.toHaveText(name);
});

test('Enter ahead of the code picks the marked entry while the focus is still on its way', async ({
	page,
	start: serve
}) => {
	const { settled } = await open(page, await serve(withoutQuotes), { path: '/repairs' });
	await settled();
	const name = (await firstRepair(page).textContent()) ?? '';
	const { release } = await holdMenus(page);
	await focusesLate(page);
	await sendAtOnce(page, 'ArchiveRepair', async () => {
		await firstRepairMenu(page).press('Enter');
		await page.keyboard.type('arch');
		await page.keyboard.press('Enter');
		release();
	});
	await expect(messages(page)).toContainText('archived');
	await expect(firstRepair(page)).not.toHaveText(name);
});

const holdFrames = async (page: Page) => {
	const frames = await page.evaluateHandle(() => {
		const draw = window.requestAnimationFrame;
		const held: FrameRequestCallback[] = [];
		window.requestAnimationFrame = (run) => held.push(run);
		const next = () => {
			for (const run of held.splice(0)) run(performance.now());
		};
		const release = () => {
			window.requestAnimationFrame = draw;
			next();
		};
		return { next, release };
	});
	const isFocused = (target: Locator) =>
		target.evaluateAll((found) => found.includes(document.activeElement as HTMLElement));
	return {
		until: (target: Locator) =>
			expect(async () => {
				if (await isFocused(target)) return;
				await frames.evaluate(({ next }) => next());
				expect(await isFocused(target)).toBe(true);
			}).toPass({ intervals: [150] }),
		release: () => frames.evaluate(({ release }) => release())
	};
};

const pictureMenus = async (page: Page, demo: Demo) => {
	const part = set.parts.find(({ name }) => name === 'Door closer');
	const { settled } = await open(page, demo, { path: `/parts/${part?.id}/edit` });
	await settled();
	const menuOf = (number: number) => button(page, `Actions for picture ${number}`);
	const { release } = await holdMenus(page);
	await tabTo(menuOf(4));
	return { menuOf, release, frames: await holdFrames(page) };
};
const press = async (page: Page, ...keys: readonly string[]) => {
	for (const key of keys) await page.keyboard.press(key);
};
const TO_THE_TOP = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter'];

test('Enter opens a menu again right after keys ahead of its code chose in it', async ({
	page,
	few
}) => {
	const { menuOf, release, frames } = await pictureMenus(page, few);
	await press(page, 'Enter', ...TO_THE_TOP);
	release();
	await frames.until(menuOf(1));
	await press(page, 'Enter');
	await frames.release();
	await expect(enabled(page).first()).toBeFocused();
});

test('Enter opens a menu again that opened and closed within one frame', async ({ page, few }) => {
	const { menuOf, release, frames } = await pictureMenus(page, few);
	await press(page, 'Enter');
	release();
	await expect(enabled(page).first()).toBeFocused();
	await press(page, ...TO_THE_TOP);
	await expect(menuOf(1)).toBeFocused();
	await press(page, 'Enter');
	await expect(enabled(page).first()).toBeFocused();
	await frames.release();
	await drawn(page);
	await expect(enabled(page).first()).toBeFocused();
});

test('an arrow in a menu that has just opened moves by one entry', async ({ page, few }) => {
	const { release, frames } = await pictureMenus(page, few);
	await press(page, 'Enter');
	release();
	await expect(enabled(page).first()).toBeFocused();
	await press(page, 'ArrowDown');
	await expect(enabled(page).nth(1)).toBeFocused();
	await frames.release();
	await drawn(page);
	await drawn(page);
	await expect(enabled(page).nth(1)).toBeFocused();
});

test('an arrow in an open menu waits for the arrow ahead of its code', async ({ page, few }) => {
	const { release, frames } = await pictureMenus(page, few);
	await press(page, 'Enter', 'ArrowDown');
	release();
	await expect(enabled(page).first()).toBeFocused();
	await press(page, 'ArrowDown');
	await frames.release();
	await expect(enabled(page).nth(2)).toBeFocused();
	await drawn(page);
	await drawn(page);
	await expect(enabled(page).nth(2)).toBeFocused();
});

test('the keys take back a save from the menu of a row', async ({ page, start: serve }) => {
	const { settled } = await open(page, await serve(withoutQuotes), { path: '/repairs' });
	await settled();
	const name = (await firstRepair(page).textContent()) ?? '';
	const { release } = await holdMenus(page);
	await firstRepairMenu(page).press('Enter');
	await page.keyboard.type('edit');
	await page.keyboard.press('Enter');
	release();
	const form = page.getByRole('dialog').filter({ has: page.getByLabel('Title') });
	await form.getByLabel('Title').fill('Wrong title');
	await form.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(messages(page)).toContainText('Wrong title saved');
	await expect(button(page, 'Undo')).toBeVisible();
	await expect(form).toHaveCount(0);
	await expect(firstRepairMenu(page)).toBeFocused();
	await page.keyboard.press('ControlOrMeta+z');
	await expect(messages(page)).toContainText(`Title is ${name} again`);
	await expect(firstRepair(page)).toHaveText(name);
});

test('the keys take a change back while the focus is at a menu that waits for its code', async ({
	page,
	start: serve
}) => {
	const [repair] = set.repairs.filter(({ archived }) => !archived);
	const { settled } = await open(page, await serve(withoutQuotes), {
		path: `/repairs/${repair?.id}`
	});
	await settled();
	await holdMenus(page);
	await sendAtOnce(page, 'ArchiveRepair', () => button(page, 'Archive').click());
	await expect(button(page, 'Undo')).toBeVisible();
	const name = account(page);
	await name.focus();
	await expect(name).toHaveAttribute('data-slot', 'menu-trigger');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(messages(page)).toContainText(`${repair?.title} is restored`);
	await expect(name).toBeFocused();
});

test('the sentence about a missing menu leaves the button of the account free on a phone', async ({
	page,
	start: serve
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await open(page, await serve(fixtures));
	await holdMenus(page, true);
	await button(page, 'Open sidebar').click();
	const account = page.getByRole('dialog').getByRole('button', { name: /Office$/ });
	await account.press('Enter');
	const message = page.getByText('The menu did not arrive. Reload the page to try again.');
	await expect(message).toBeInViewport({ ratio: 1 });
	const [sentence, free] = [await message.boundingBox(), await account.boundingBox()];
	expect((sentence?.y ?? 844) + (sentence?.height ?? 0)).toBeLessThan(free?.y ?? 0);
});

for (const { what, widths, start, from } of PLACES)
	for (const width of widths)
		for (const colorScheme of ['light', 'dark'] as const)
			test(`${what} looks the same before and after its code at ${width} px, ${colorScheme}`, async ({
				page,
				start: serve
			}) => {
				await page.setViewportSize({ width, height: 900 });
				await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
				await start(page, await serve(fixtures));
				const { release } = await holdMenus(page);
				const trigger = from(page);
				await expect(trigger).toBeVisible();
				await page.evaluate(() => document.fonts.ready);
				await page.addStyleTag({ content: '* { scrollbar-width: none !important }' });
				await page.keyboard.press('Shift');
				await trigger.focus();
				await drawn(page);
				const look = async () => {
					const place = await trigger.boundingBox();
					if (!place) throw new Error('the button has no box');
					const clip = {
						x: Math.max(0, place.x - 8),
						y: Math.max(0, place.y - 8),
						width: place.width + 16,
						height: place.height + 16
					};
					return { place, shot: await page.screenshot({ clip, animations: 'disabled' }) };
				};
				const before = await look();
				await expect(trigger).toHaveAttribute('data-slot', 'menu-trigger');
				release();
				await expect(trigger).not.toHaveAttribute('data-slot', 'menu-trigger');
				await expect(trigger).toBeFocused();
				await drawn(page);
				const after = await look();
				expect(after.place).toEqual(before.place);
				expect(after.shot.equals(before.shot)).toBe(true);
			});

import { expect, type Page } from '@playwright/test';
import { firstFocus, holdTasks, open, set, test } from './demo.ts';

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const studio = set.rooms[0]!;
const confirmed = set.bookings.find(({ status }) => status === 'confirmed')!;
const few = { ...set, bookings: [confirmed], repairs: [], quotes: [] };

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const surface = (page: Page) => page.getByRole('dialog');
const question = (page: Page) => page.getByRole('alertdialog');

const drawEvery = (page: Page, wait: number) =>
	page.evaluate((wait) => {
		const native = window.requestAnimationFrame.bind(window);
		window.requestAnimationFrame = (draw) =>
			wait === 0 ? native(draw) : native(() => setTimeout(() => native(draw), wait));
	}, wait);

const pick = async (page: Page, menu: string, item: string) => {
	await button(page, menu).click();
	await page.getByRole('menuitem', { name: item, exact: true }).click();
	await expect(surface(page)).toBeInViewport({ ratio: 1 });
	await firstFocus(page);
};

const rename = (page: Page, name: string) => page.getByLabel('Name', { exact: true }).fill(name);

const CLOSINGS: ReadonlyArray<readonly [string, (page: Page) => Promise<void>]> = [
	['Cancel', (page) => button(page, 'Cancel').click()],
	['Escape', (page) => page.keyboard.press('Escape')],
	['Back', async (page) => void (await page.goBack())],
	[
		'a save',
		async (page) => {
			await rename(page, `${studio.name} ${Math.random()}`);
			await button(page, 'Save').click();
		}
	],
	[
		'Discard in the question over it',
		async (page) => {
			await rename(page, 'Another name');
			await button(page, 'Cancel').click();
			await expect(question(page)).toBeVisible();
			await button(page, 'Discard').click();
		}
	]
];

const swipeDown = async (page: Page) => {
	const box = await surface(page).boundingBox();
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
	for (const share of [0.2, 0.4, 0.6, 0.8]) await touch('touchMove', share);
	await touch('touchEnd', 0.8);
	await finger.detach();
};

test.use({ contextOptions: { reducedMotion: 'reduce' } });

for (const wait of [0, 40])
	test.describe(`with ${wait} ms more before each frame`, () => {
		for (const [way, close] of CLOSINGS)
			test(`a form from the menu gives the focus back to its button after ${way}`, async ({
				page,
				start
			}) => {
				await page.setViewportSize(PHONE);
				await open(page, await start(few), { path: `/rooms/${studio.id}` });
				await expect(button(page, 'More actions')).toBeVisible();
				await drawEvery(page, wait);
				for (const round of ['cold', 'warm'])
					await test.step(round, async () => {
						await pick(page, 'More actions', 'Edit');
						await close(page);
						await expect(surface(page)).toHaveCount(0);
						await expect(button(page, 'More actions')).toBeFocused();
					});
			});

		for (const [way, close] of [...CLOSINGS.slice(0, 2), ['a swipe', swipeDown] as const])
			test(`a sheet from the menu gives the focus back to its button after ${way}`, async ({
				page,
				start,
				browserName
			}) => {
				test.skip(
					way === 'a swipe' && browserName !== 'chromium',
					'Only Chromium has newCDPSession, which moves a finger'
				);
				await page.setViewportSize(PHONE);
				await open(page, await start(few), { path: `/bookings/${confirmed.id}` });
				await expect(button(page, 'More actions')).toBeVisible();
				await drawEvery(page, wait);
				for (const round of ['cold', 'warm'])
					await test.step(round, async () => {
						await pick(page, 'More actions', 'Resend code');
						await close(page);
						await expect(surface(page)).toHaveCount(0);
						await expect(button(page, 'More actions')).toBeFocused();
					});
			});

		test('a dialog from the menu of a row gives the focus back to the button of the row', async ({
			page,
			start
		}) => {
			await page.setViewportSize(DESKTOP);
			await open(page, await start(few));
			const menu = `Actions for BK-${confirmed.id}`;
			await expect(button(page, menu)).toBeVisible();
			await drawEvery(page, wait);
			for (const round of ['cold', 'warm', 'warm again'])
				await test.step(round, async () => {
					await pick(page, menu, 'Resend code');
					await button(page, 'Cancel').click();
					await expect(surface(page)).toHaveCount(0);
					await expect(button(page, menu)).toBeFocused();
				});
		});
	});

for (const viewport of [PHONE, DESKTOP])
	test(`a form gives the focus back after a Discard as fast as the question at ${viewport.width} px`, async ({
		page,
		start
	}) => {
		const tasks = await holdTasks(page, undefined, { framesRun: true });
		await page.setViewportSize(viewport);
		await open(page, await start(few), { path: `/bookings/${confirmed.id}` });
		const [menu, edit] = [button(page, 'More actions'), button(page, 'Edit')];
		await expect(menu.or(edit)).toBeVisible();
		const opener = (await menu.isVisible()) ? menu : edit;
		if (opener === menu) await pick(page, 'More actions', 'Edit');
		else await edit.click();
		await firstFocus(page);
		await page.getByLabel('Reason').fill('Another reason');
		await tasks.fromNextPopup();
		await button(page, 'Cancel').click();
		await expect(page.getByRole('alertdialog').locator(':focus')).toHaveCount(1);
		await button(page, 'Discard').click();
		await tasks.release();
		await expect(surface(page)).toHaveCount(0);
		await expect(opener).toBeFocused();
	});

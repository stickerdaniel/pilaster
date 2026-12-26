import { expect, type Page } from '@playwright/test';
import type { Room } from '../src/room.ts';
import { manifest, open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const room = few.rooms.find(({ id }) => id === manifest.R6.roomId) as Room;
const WEBSITE = 'https://northwharf.example';
const ON_THE_WEBSITE = 'Room on the website (opens in a new tab)';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const box = (page: Page) => page.getByRole('group', { name: 'Actions' });

const keptIn = (page: Page) =>
	page.evaluate(() =>
		JSON.stringify([
			...[localStorage, sessionStorage].map((storage) =>
				Array.from(storage, (_, index) => storage.getItem(storage.key(index) ?? ''))
			),
			history.state,
			location.href,
			document.documentElement.outerHTML
		])
	);

for (const [width, height] of [
	[1440, 900],
	[390, 844]
] as const) {
	test(`a person runs the calendar link of a row, copies it and closes at ${width} px`, async ({
		page,
		context,
		browserName,
		start
	}) => {
		if (browserName === 'chromium') await context.grantPermissions(['clipboard-write']);
		const logged: string[] = [];
		page.on('console', (message) => logged.push(message.text()));
		page.on('request', (request) => logged.push(request.url(), request.postData() ?? ''));
		await page.setViewportSize({ width, height });
		await open(page, await start(few), { path: '/rooms' });
		const menu = button(page, `Actions for ${room.name}`);
		await menu.click();
		await page.getByRole('menuitem', { name: 'Calendar link' }).click();
		const dialog = page.getByRole('dialog', { name: `Calendar link of ${room.name}` });
		await dialog.getByRole('button', { name: 'Make the link' }).click();

		await expect(dialog.getByRole('heading')).toBeFocused();
		await expect(dialog).toBeInViewport({ ratio: 1 });
		const address = (await dialog.getByRole('definition').textContent()) ?? '';
		const key = /\/([\w-]{32})\.ics$/.exec(address)?.[1] ?? 'no key';
		expect(address).toBe(`${WEBSITE}/calendar/rooms/${key}.ics`);
		expect(await keptIn(page)).toContain(key);

		const copy = dialog.getByRole('button', { name: 'Copy address' });
		await copy.focus();
		await page.keyboard.press('Enter');
		await expect(dialog.getByRole('status')).toHaveText('Copied');
		await expect(dialog.locator(':focus')).toHaveText(/Copied/);

		await dialog.getByText('Close', { exact: true }).click();
		await expect(dialog).toHaveCount(0);
		await expect(menu).toBeFocused();
		expect(page.url()).toBe('http://localhost/rooms');
		const search = page.getByRole('searchbox', { name: 'Search rooms' });
		await search.focus();
		await page.keyboard.press('ControlOrMeta+V');
		await expect(search).toHaveValue(address);
		await search.fill('');
		await expect(page.locator('tbody [data-row-link]')).toHaveCount(25);
		expect(await keptIn(page)).not.toContain(key);

		await page.goto(`http://localhost/rooms/${room.id}`);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(room.name);
		await expect(page.getByRole('region', { name: 'History' })).toBeVisible();
		expect(await keptIn(page)).not.toContain(key);
		expect(logged.join('\n')).not.toContain(key);
	});

	test(`a reload while the answer is open leaves nothing of it at ${width} px`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height });
		await open(page, await start(few), { path: `/rooms/${room.id}` });
		await box(page).getByRole('button', { name: 'Calendar link' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('button', { name: 'Make the link' }).click();
		await expect(dialog.getByRole('heading')).toBeFocused();
		await expect(dialog.getByRole('definition')).toHaveText(/\.ics$/);
		await page.reload();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(room.name);
		await expect(dialog).toHaveCount(0);
		expect(await keptIn(page)).not.toContain('.ics');
	});

	test(`a link to the website opens a tab with a middle click and with a click at ${width} px`, async ({
		page,
		context,
		start
	}) => {
		await page.setViewportSize({ width, height });
		await context.route(`${WEBSITE}/**`, (route) =>
			route.fulfill({ contentType: 'text/html', body: '<h1>Northwharf</h1>' })
		);
		await open(page, await start(few), { path: '/rooms' });
		const lands = async (press: () => Promise<void>, path: string) => {
			const [tab] = await Promise.all([context.waitForEvent('page'), press()]);
			await expect(tab.getByRole('heading')).toHaveText('Northwharf');
			expect(tab.url()).toBe(`${WEBSITE}/${path}`);
			expect(await tab.evaluate(() => [window.opener, document.referrer])).toEqual([null, '']);
			await tab.close();
		};
		const website = page.getByRole('link', { name: 'Website (opens in a new tab)' });
		await lands(() => website.click({ button: 'middle' }), 'rooms');
		await lands(() => website.click(), 'rooms');

		const menu = button(page, `Actions for ${room.name}`);
		const item = page.getByRole('menuitem', { name: ON_THE_WEBSITE });
		await menu.click();
		await lands(() => item.click({ button: 'middle' }), `rooms/${room.id}`);
		if (!(await item.isVisible())) await menu.click();
		await lands(() => item.click(), `rooms/${room.id}`);
		await expect(item).toBeHidden();
		await menu.focus();
		await page.keyboard.press('Enter');
		await expect(item).toBeVisible();
		await lands(async () => {
			await page.keyboard.press('End');
			await page.keyboard.press('ArrowUp');
			await expect(item).toBeFocused();
			await page.keyboard.press('Enter');
		}, `rooms/${room.id}`);
		expect(page.url()).toBe('http://localhost/rooms');
	});
}

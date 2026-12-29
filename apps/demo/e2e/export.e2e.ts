import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { holdBack, open, set, test, visit } from './demo.ts';

const [first] = set.repairs as [(typeof set.repairs)[number]];
const repair = (id: string, title: string, rest: object = {}) => ({
	...first,
	id,
	title,
	cost: 20,
	due: '2027-01-15',
	trades: [],
	partIds: [],
	internal: false,
	archived: false,
	...rest
});
const room = set.rooms.find(({ id }) => id === first.roomId)?.name;
const fixtures = {
	...set,
	bookings: set.bookings.slice(0, 8),
	repairs: [
		repair('a', '=1+2', { due: '2027-01-14' }),
		repair('b', 'Tube 6", steel; long'),
		repair('c', '+49 241 80', { due: null, cost: null }),
		repair('d', 'Kept', { archived: true })
	]
};

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const opener = (page: Page) => button(page, /^Your actions/);
const panel = (page: Page) => page.getByRole('dialog', { name: 'Your actions' });
const fileAfter = async (page: Page, act: () => Promise<unknown>) => {
	const [download] = await Promise.all([page.waitForEvent('download'), act()]);
	return {
		name: download.suggestedFilename(),
		text: await readFile(await download.path(), 'utf8')
	};
};

for (const { locale, sign } of [
	{ locale: 'de-DE', sign: ';' },
	{ locale: 'en-US', sign: ',' }
])
	test.describe(`a browser in ${locale}`, () => {
		test.use({ locale, timezoneId: 'Europe/Berlin' });

		test(`divides the columns by ${sign} and writes the hour of the list`, async ({
			page,
			start
		}) => {
			await open(page, await start(fixtures), { path: '/repairs' });
			const active = await fileAfter(page, () => button(page, 'Export 3 repairs').click());
			expect(active.name).toMatch(/^repairs-\d{4}-\d\d-\d\d\.csv$/);
			const line = (...cells: readonly unknown[]) =>
				`${cells.map((cell) => `"${cell}"`).join(sign)}\r\n`;
			expect(active.text).toBe(
				[
					`\uFEFF${line('Title', 'Room', 'Due on', 'Cost in coins', 'Trades', 'Parts')}`,
					line("'=1+2", room, '2027-01-14', '20', '', ''),
					line('Tube 6"", steel; long', room, '2027-01-15', '20', '', ''),
					line('+49 241 80', room, '', '', '', '')
				].join('')
			);
			await expect(panel(page)).toContainText('The file with 3 rows is saved.');

			await visit(page, '/archived-by-me');
			const shown = await page
				.locator('tbody')
				.getByText(/ [AP]M$/)
				.last()
				.innerText();
			const kept = await fileAfter(page, () => button(page, 'Export 1 repair').click());
			const [, day, clock] = /"(\d{4}-\d\d-\d\d) (\d\d:\d\d)"\r\n$/.exec(kept.text) ?? [];
			const inFile = new Date(`${day}T${clock}Z`).getTime();
			expect(inFile).toBe(new Date(`${shown.replace('\u202f', ' ')} UTC`).getTime());
			expect(inFile).toBeGreaterThan(Date.now());
		});
	});

test('the person goes on in the admin while the file is made, a closed tab asks first, and Close leaves the keyboard on the page', async ({
	page,
	start
}) => {
	await open(page, await start(fixtures), { path: '/repairs' });
	const { held, release } = await holdBack(page, 'RepairExport');
	const asked: string[] = [];
	page.on('dialog', async (dialog) => {
		asked.push(dialog.type());
		await dialog.dismiss();
	});
	await button(page, 'Export 3 repairs').click();
	await expect(panel(page)).toContainText('0 of 3 rows');
	await expect(opener(page)).toHaveText(/Exporting repairs 0%/);
	await expect.poll(() => held.length).toBe(1);
	await page.getByRole('link', { name: 'Rooms', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
	await expect(panel(page)).toHaveCount(0);
	await page.close({ runBeforeUnload: true });
	await expect.poll(() => asked).toEqual(['beforeunload']);
	const { text } = await fileAfter(page, async () => release());
	expect(text.split('\r\n')).toHaveLength(5);
	await expect(opener(page)).toHaveText(/File saved/);
	const mayClose = () =>
		page.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
	expect(await mayClose()).toBe(true);
	await opener(page).press('Enter');
	await button(page, 'Close: Exported repairs').press('Enter');
	await expect(opener(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeFocused();
});

test('a panel that closes takes a saved export along and keeps a stopped one', async ({
	page,
	start
}) => {
	const demo = await start(fixtures);
	await open(page, demo, { path: '/repairs' });
	await fileAfter(page, () => button(page, 'Export 3 repairs').click());
	await expect(panel(page)).toContainText('The file with 3 rows is saved.');
	await opener(page).click();
	await expect(opener(page)).toHaveCount(0);

	await Effect.runPromise(demo.makeMember('1'));
	await button(page, 'Export 3 repairs').click();
	await expect(panel(page)).toContainText('you may no longer export repairs');
	await opener(page).click();
	await expect(panel(page)).toHaveCount(0);
	await page.getByRole('link', { name: 'Rooms', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
	await expect(opener(page)).toHaveText(/Export stopped/);
});

for (const { width, words } of [
	{ width: 1440, words: true },
	{ width: 390, words: false }
])
	test(`Cancel at ${width} px keeps the keyboard in the panel, and Close gives it back to Export`, async ({
		page,
		start
	}) => {
		await page.setViewportSize({ width, height: 900 });
		await open(page, await start(fixtures), { path: '/repairs' });
		const { held, release } = await holdBack(page, 'RepairExport');
		await button(page, 'Export 3 repairs').press('Enter');
		await expect.poll(() => held.length).toBe(1);
		await expect(opener(page).getByText('Exporting repairs 0%')).toBeVisible({ visible: words });
		await expect(opener(page).getByText('0%', { exact: true })).toBeVisible({ visible: !words });
		await button(page, 'Cancel: Exporting repairs').press('Enter');
		await expect(panel(page)).toContainText('You canceled it. No file was saved.');
		const close = button(page, 'Close: Export of repairs');
		await expect(close).toBeFocused();
		await close.press('Enter');
		await expect(opener(page)).toHaveCount(0);
		await expect(button(page, 'Export 3 repairs')).toBeFocused();
		release();
	});

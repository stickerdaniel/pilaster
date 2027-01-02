import { expect, type Locator, type Page } from '@playwright/test';
import { manifest, open, set, test } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const FROM_THE_MIDDLE = 21;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const sidebar = (page: Page) => page.getByRole('dialog', { name: 'Sidebar' });
const menu = (page: Page) => page.getByRole('menu');

for (const { what, path, name, person, opens, look } of [
	{
		what: 'the sidebar',
		path: '/bookings',
		name: 'Open sidebar',
		person: '1',
		opens: sidebar,
		look: 32
	},
	{
		what: 'the actions of a list',
		path: '/rooms',
		name: 'Actions',
		person: '1',
		opens: menu,
		look: 36
	},
	{
		what: 'the actions of a record',
		path: `/rooms/${manifest.R4.roomId}`,
		name: 'More actions',
		person: '1',
		opens: menu,
		look: 36
	},
	{
		what: 'the sidebar of a member',
		path: '/bookings',
		name: 'Open sidebar',
		person: '3',
		opens: sidebar,
		look: 32
	}
])
	test(`a press beside the icon on a touch screen opens ${what}`, async ({ browser, start }) => {
		const context = await browser.newContext({
			viewport: { width: 390, height: 844 },
			hasTouch: true
		});
		const page = await context.newPage();
		await open(page, await start(few), { path, person });
		await expect(button(page, name)).toBeVisible();
		const middle = async (target: Locator) => {
			const box = await target.boundingBox();
			if (!box) throw new Error('nothing is shown there');
			expect([box.width, box.height]).toEqual([look, look]);
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		};
		for (const [right, down] of [
			[-1, 0],
			[1, 0],
			[0, -1],
			[0, 1]
		] as const) {
			const { x, y } = await middle(button(page, name));
			await page.mouse.click(x + right * FROM_THE_MIDDLE, y + down * FROM_THE_MIDDLE);
			await expect(opens(page)).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(opens(page)).toHaveCount(0);
		}
		await page.unrouteAll({ behavior: 'ignoreErrors' });
		await context.close();
	});

test('a press below the cross of a tag on a touch screen takes the tag away', async ({
	browser,
	start
}) => {
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true
	});
	const page = await context.newPage();
	const [repair] = set.repairs;
	const { settled } = await open(page, await start(few), { path: `/repairs/${repair?.id}/edit` });
	await settled();
	const crosses = page.getByRole('toolbar', { name: 'Tags' }).getByRole('button');
	await expect(crosses).toHaveCount(repair?.tags.length ?? 0);
	await crosses.first().scrollIntoViewIfNeeded();
	const box = await crosses.first().boundingBox();
	if (!box) throw new Error('nothing is shown there');
	expect(box.height).toBe(24);
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 15);
	await expect(crosses).toHaveCount((repair?.tags.length ?? 0) - 1);
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await context.close();
});

test('a menu stays open when a person holds the mouse beside its icon', async ({
	browser,
	start
}) => {
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true
	});
	const page = await context.newPage();
	await open(page, await start(few), { path: '/rooms', person: '1' });
	const actions = button(page, 'Actions');
	await actions.click();
	await expect(menu(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
	const box = await actions.boundingBox();
	if (!box) throw new Error('nothing is shown there');
	const beside = [box.x + box.width / 2 - FROM_THE_MIDDLE, box.y + box.height / 2] as const;
	await page.mouse.move(...beside);
	await page.mouse.down();
	await expect(menu(page)).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(([x, y]) => !document.elementFromPoint(x, y)?.closest('button'), beside)
		)
		.toBe(true);
	await page.mouse.up();
	await menu(page).getByRole('menuitem', { name: 'Calendar link' }).click();
	await expect(page.getByRole('dialog', { name: 'Calendar link' })).toBeVisible();
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await context.close();
});

for (const path of ['/repairs', '/overview'])
	test(`a tap on the name of the admin shows the overview without the sidebar from ${path}`, async ({
		browser,
		start
	}) => {
		const context = await browser.newContext({
			viewport: { width: 390, height: 844 },
			hasTouch: true
		});
		const page = await context.newPage();
		await open(page, await start(few), { path });
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await button(page, 'Open sidebar').tap();
		await sidebar(page).getByRole('link', { name: 'Pilaster admin' }).tap();
		await expect(sidebar(page)).toHaveCount(0);
		await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
		await expect(button(page, 'Open sidebar')).toBeFocused();
		await page.unrouteAll({ behavior: 'ignoreErrors' });
		await context.close();
	});

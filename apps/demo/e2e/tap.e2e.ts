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
	test(`a finger that lands beside the icon opens ${what}`, async ({ browser, start }) => {
		const context = await browser.newContext({
			viewport: { width: 390, height: 844 },
			hasTouch: true,
			isMobile: true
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

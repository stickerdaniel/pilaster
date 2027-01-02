import { expect, type Locator, type Page } from '@playwright/test';
import { open, set, standsStill, tabTo, test, three } from './demo.ts';
import { contrastOf } from './contrast.ts';

const LONG_WORD = 'Donaudampfschifffahrtsgesellschaftskapitänspatent'.repeat(2);
const few = { ...set, bookings: set.bookings.slice(0, 40) };

const part = (page: Page, slot: string) =>
	page.locator(`[data-slot=${slot}]`).filter({ visible: true });
const rows = (page: Page) => page.locator('tbody tr');
const boxOf = async (locator: Locator) => {
	const box = await locator.boundingBox();
	if (!box) throw new Error('nothing is shown there');
	return box;
};

const strengthOf = (locator: Locator) =>
	locator.evaluate((node) => {
		let strength = 1;
		for (let each: Element | null = node; each; each = each.parentElement)
			strength *= Number(getComputedStyle(each).opacity);
		return strength;
	});

test('a person reads in full strength why a menu has no action', async ({ page, start }) => {
	await page.route('**/assets/record-menu-*.js', (route) => route.abort());
	const bookings = three.bookings.map((booking) => ({ ...booking, status: 'requested' as const }));
	await open(page, await start({ ...three, bookings }), { path: '/requests' });
	await rows(page)
		.first()
		.getByRole('button', { name: /^Actions/ })
		.click();
	const reason = page.getByRole('menuitem');
	await expect(reason).toHaveText('The actions did not arrive. Reload the page to try again.');
	await expect.poll(() => strengthOf(reason)).toBe(1);
});

test('a list says that nothing fits, above the row for a new record', async ({ page, start }) => {
	const { settled } = await open(page, await start(few), {
		path: `/repairs/${set.repairs[0]?.id}/edit`
	});
	await settled();
	await page.getByRole('combobox', { name: 'Room' }).click();
	await page.getByRole('combobox', { name: 'Search room' }).fill('zzz');
	await expect(page.getByRole('option')).toHaveText(['New room “zzz”']);
	await expect(part(page, 'combobox-empty')).toBeVisible();
	await expect(part(page, 'combobox-empty')).not.toBeEmpty();
});

test('the tick of a chosen row stands out while the row is marked', async ({ page, start }) => {
	const { settled } = await open(page, await start(few), {
		path: `/repairs/${set.repairs[0]?.id}/edit`
	});
	await settled();
	await page.getByRole('combobox', { name: 'Parts' }).click();
	const chosen = page.getByRole('option', { name: 'Hinge', exact: true });
	await chosen.hover();
	await expect(chosen).toHaveAttribute('data-highlighted', '');
	const [tick, box] = await chosen
		.locator('[data-checked]')
		.evaluate((node) => [
			getComputedStyle(node.querySelector('path') ?? node).stroke,
			getComputedStyle(node).backgroundColor
		]);
	expect(await contrastOf(page, tick ?? '', box ?? '')).toBeGreaterThan(3);
});

test('a popup casts its shadow without a box around it', async ({ page, start }) => {
	const { settled } = await open(page, await start(few), {
		path: `/repairs/${set.repairs[0]?.id}/edit`
	});
	await settled();
	const isBare = (popup: Locator) =>
		popup.evaluate((node) => {
			const { backgroundColor, borderTopWidth, overflow } = getComputedStyle(
				node.parentElement ?? node
			);
			return { backgroundColor, borderTopWidth, overflow };
		});
	const bare = { backgroundColor: 'rgba(0, 0, 0, 0)', borderTopWidth: '0px', overflow: 'visible' };
	await page.getByRole('combobox', { name: 'Room' }).click();
	await expect(part(page, 'combobox-content')).toBeVisible();
	expect(await isBare(part(page, 'combobox-content'))).toEqual(bare);
	await page.keyboard.press('Escape');
	await page.locator('#sidebar button[aria-haspopup="menu"]').last().click();
	await expect(part(page, 'dropdown-menu-content')).toBeVisible();
	expect(await isBare(part(page, 'dropdown-menu-content'))).toEqual(bare);
});

test('a tip holds a long word', async ({ page, start }) => {
	const persons = set.persons.map((person) =>
		person.id === three.bookings[0]?.personId ? { ...person, name: LONG_WORD } : person
	);
	const { settled } = await open(page, await start({ ...three, persons }));
	await settled(/\/assets\/tip-[^/]+\.js$/);
	await rows(page).first().getByText(LONG_WORD).hover();
	const tip = part(page, 'tooltip-content');
	await expect(tip).toBeVisible();
	await expect
		.poll(() => tip.evaluate((node) => node.scrollWidth - node.clientWidth))
		.toBeLessThanOrEqual(0);
});

test('the arrow of a tip stands at its edge, above a button and beside the sidebar', async ({
	page,
	start
}) => {
	await open(page, await start(few), { path: '/overview' });
	const tip = part(page, 'tooltip-content');
	const middles = async (side: string) => {
		await expect(tip).toHaveAttribute('data-side', side);
		await standsStill(page);
		const [box, arrow] = [await boxOf(tip), await boxOf(tip.locator('> div'))];
		return { box, x: arrow.x + arrow.width / 2, y: arrow.y + arrow.height / 2 };
	};
	await page.getByRole('button', { name: 'About Bookings held' }).focus();
	const above = await middles('top');
	expect(above.y).toBeLessThan(above.box.y + above.box.height);
	await page.getByRole('button', { name: 'Toggle sidebar' }).click();
	await page.locator('#sidebar').getByRole('link', { name: 'Repairs', exact: true }).hover();
	const beside = await middles('right');
	expect(beside.x).toBeGreaterThan(beside.box.x);
});

test('a person can select the text of a tip beside the sidebar', async ({ page, start }) => {
	await open(page, await start(few), { path: '/bookings' });
	await page.getByRole('button', { name: 'Toggle sidebar' }).click();
	await page.locator('#sidebar').getByRole('link', { name: 'Repairs', exact: true }).hover();
	await expect(part(page, 'tooltip-content')).toHaveCSS('user-select', 'text');
});

test('a tip leaves the page with its button', async ({ page, start }) => {
	await page.setViewportSize({ width: 1440, height: 600 });
	await open(page, await start(few), { path: '/overview' });
	await page.getByRole('button', { name: 'About Bookings held' }).focus();
	await expect(part(page, 'tooltip-content')).toBeVisible();
	await page.locator('[data-slot=content]').evaluate((node) => node.scrollBy(0, 900));
	await expect(part(page, 'tooltip-content')).toHaveCount(0);
	await page.locator('[data-slot=content]').evaluate((node) => node.scrollBy(0, -900));
	await expect(part(page, 'tooltip-content')).toBeVisible();
});

test('a filter stays inside of a low window', async ({ page, start }) => {
	await page.setViewportSize({ width: 1440, height: 340 });
	await open(page, await start(few), { path: '/bookings' });
	await tabTo(page.getByRole('button', { name: /^Filter/ }));
	await page.keyboard.press('Enter');
	await page.getByRole('option', { name: 'End', exact: true }).click();
	await expect(page.getByRole('grid')).toBeVisible();
	const popup = part(page, 'popover-content');
	await expect(popup).toBeVisible();
	await expect
		.poll(async () => {
			const { y, height } = await boxOf(popup);
			return y >= 0 && y + height <= 340;
		})
		.toBe(true);
});

for (const [what, path, role, name] of [
	['menu', '/bookings', 'button', /^Actions for/],
	['filter', '/bookings', 'button', 'All statuses'],
	['select', '/bookings', 'combobox', 'Rows per page'],
	['dialog', '/repairs?cost=..200', 'button', 'Save view']
] as const)
	test(`a ${what} that has faded out does not come back`, async ({ page, start }) => {
		const { settled } = await open(page, await start(few), { path });
		await settled();
		await page.getByRole(role, { name }).first().click();
		const popup = page.locator('[data-slot$=-content][data-open]').filter({ visible: true });
		await expect(popup).toHaveCount(1);
		const shown = await popup.evaluateHandle(async (node) => {
			await Promise.all(node.getAnimations().map(({ finished }) => finished));
			const strengths: number[] = [];
			const look = () => {
				if (node.getClientRects().length === 0) return;
				strengths.push(Number(getComputedStyle(node).opacity));
				requestAnimationFrame(look);
			};
			look();
			return strengths;
		});
		await page.keyboard.press('Escape');
		await expect(popup).toHaveCount(0);
		await expect(page.locator('[data-slot$=-content][data-closed]:visible')).toHaveCount(0);
		const strengths = await shown.jsonValue();
		expect(strengths.at(0)).toBe(1);
		expect(strengths.at(-1)).toBeLessThan(0.5);
	});

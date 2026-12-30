import { expect, type Page } from '@playwright/test';
import { firstFocus, open, set, test } from './demo.ts';

const [repair] = set.repairs.filter(({ archived, internal }) => !archived && !internal) as [
	(typeof set.repairs)[number]
];
const [linked, ...others] = set.firms.map(({ id, name }) => ({ id, name })) as [
	{ readonly id: string; readonly name: string },
	...Array<{ readonly id: string; readonly name: string }>
];
const DAY = '2027-01-04';
const few = {
	...set,
	bookings: set.bookings.slice(0, 8),
	quotes: [{ repair: repair.id, firm: linked.id, price: 120, day: DAY }]
};
const PAGE = `/repairs/${repair.id}`;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const firms = (page: Page) => page.getByRole('region', { name: 'Firms', exact: true });
const panel = (page: Page) => page.getByRole('dialog', { name: `Add firms to ${repair.title}` });
const choice = (page: Page) => panel(page).getByRole('combobox', { name: 'Firm' });
const pick = async (page: Page, name: string) => {
	await choice(page).fill(name);
	await expect(page.getByRole('option')).toHaveText([new RegExp(`^${name}`), `New firm “${name}”`]);
	await page.keyboard.press('Enter');
};

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 }
]) {
	test(`the keyboard links two firms to a repair at ${viewport.width} px, and the focus returns`, async ({
		page,
		start
	}) => {
		const [first, second] = others as [(typeof others)[number], (typeof others)[number]];
		await page.setViewportSize(viewport);
		await open(page, await start(few), { path: PAGE });
		await expect(firms(page).locator('tbody a')).toHaveText([linked.name]);
		await button(page, 'Add firms').press('Enter');
		await expect(panel(page)).toBeVisible();
		await firstFocus(page);
		await expect(choice(page)).toBeFocused();
		await expect(button(page, 'Add')).toBeInViewport();
		await pick(page, first.name);
		await pick(page, second.name);
		await panel(page).getByLabel('Price').fill('95');
		await panel(page).getByLabel('Day').fill(DAY);
		await button(page, 'Add 2 firms').press('Enter');
		await expect(panel(page)).toHaveCount(0);
		await expect(firms(page).locator('tbody a')).toHaveCount(3);
		await expect(button(page, 'Add firms')).toBeFocused();
		await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
	});
}

test('the panel stands beside the page of the repair, which stays open to read and to scroll', async ({
	page,
	start
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page, await start(few), { path: PAGE });
	await button(page, 'Add firms').click();
	await firstFocus(page);
	const heading = page.getByRole('heading', { level: 1 });
	await expect(heading).toBeInViewport();
	const box = await panel(page).boundingBox();
	const title = await heading.boundingBox();
	expect((title?.x ?? 0) + (title?.width ?? 0)).toBeLessThanOrEqual(box?.x ?? 0);
	await page.mouse.move((title?.x ?? 0) + 5, (title?.y ?? 0) + 5);
	await page.mouse.wheel(0, 10_000);
	await expect(heading).not.toBeInViewport();
	await expect(panel(page)).toBeInViewport();
});

test('a firm that is linked already cannot be chosen', async ({ page, start }) => {
	await open(page, await start(few), { path: PAGE });
	await button(page, 'Add firms').click();
	await choice(page).click();
	const option = page.getByRole('option', { name: linked.name });
	await expect(option).toContainText('Linked already');
	await expect(option).toBeDisabled();
	await choice(page).fill(linked.name);
	await page.keyboard.press('Enter');
	await expect(panel(page).locator('[data-slot=combobox-chip]')).toHaveCount(0);
});

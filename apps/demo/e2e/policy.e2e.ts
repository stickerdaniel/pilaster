import { expect } from '@playwright/test';
import { account, open, test } from './demo.ts';
import { underPolicyOfDocs } from './policy.ts';

const SCRIPT = '**/assets/index-*.js';

test('a page with the policy of the docs refuses nothing, and a menu opens beside its button', async ({
	page,
	few
}) => {
	const notAllowed = await underPolicyOfDocs(page, few.url);
	await page.route(SCRIPT, (route) => route.abort(), { times: 1 });
	await open(page, few);
	await page.getByRole('button', { name: 'Load it again' }).click();
	await expect(page.getByRole('row')).toHaveCount(4);
	await account(page).click();
	await expect(page.getByRole('menu')).toBeVisible();
	const [button, menu] = await Promise.all([
		account(page).boundingBox(),
		page.getByRole('menu').boundingBox()
	]);
	if (!button || !menu) throw new Error('The menu is closed');
	expect(Math.abs(menu.x - button.x - button.width)).toBeLessThan(20);
	expect(Math.abs(menu.y + menu.height - button.y - button.height)).toBeLessThan(20);
	expect(notAllowed).toEqual([]);
});

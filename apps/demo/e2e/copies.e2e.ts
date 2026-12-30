import { expect } from '@playwright/test';
import { open, set, test } from './demo.ts';

const [kitchen] = set.locations as [(typeof set.locations)[number]];
const COPY = `/locations/new?copy-of=${kitchen.id}`;

test('Back asks before it drops what a person typed into a copy, and a reload brings the copy back', async ({
	page,
	few
}) => {
	await open(page, few, { path: `/locations/${kitchen.id}` });
	const form = page.getByRole('dialog', { name: 'New location' });
	const name = form.getByLabel('Name', { exact: true });
	const question = page.getByRole('alertdialog', { name: 'Discard what you typed?' });
	const answer = (text: string) => question.getByRole('button', { name: text }).click();
	const duplicate = page.getByRole('button', { name: 'Duplicate', exact: true });

	await duplicate.click();
	await expect(name).toHaveValue(kitchen.name);
	await name.fill('Amber Attic');
	await page.evaluate(() => history.back());
	await answer('Keep editing');
	await expect(question).toHaveCount(0);
	await expect(name).toHaveValue('Amber Attic');
	expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(COPY);

	const warning = page.waitForEvent('dialog');
	const reload = page.reload();
	await (await warning).accept();
	await reload;
	await expect(form.getByText(`Copy of ${kitchen.name}`)).toBeVisible();
	await expect(name).toHaveValue(kitchen.name);

	await name.fill('Amber Attic');
	await page.evaluate(() => history.back());
	await answer('Discard');
	await expect(form).toHaveCount(0);
	await expect(page).toHaveURL(new RegExp(`/locations/${kitchen.id}$`));
	await duplicate.click();
	await expect(name).toHaveValue(kitchen.name);
});

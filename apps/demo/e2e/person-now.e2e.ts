import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { open, returnToTab, set, test, write } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const room = few.rooms[0];

const account = (page: Page, name: string) => page.getByRole('button', { name });
const named = (page: Page) => page.getByLabel('Name', { exact: true });

test('a reload and a second tab open with the name and the role that the server told', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: '/rooms', person: '4' });
	await expect(page.getByRole('button', { name: 'New room' })).toBeVisible();
	await Effect.runPromise(demo.changePerson('4', { name: 'Ada Moor', role: 'reception' }));
	await returnToTab(page);
	await expect(account(page, 'Ada Moor')).toContainText('Reception');
	await expect(page.getByRole('button', { name: 'New room' })).toHaveCount(0);

	const second = await page.context().newPage();
	for (const tab of [page, second]) {
		await tab.route('**/api/', (route) => route.abort());
		const asked = tab.waitForRequest('**/api/');
		await tab.goto(page.url());
		await asked;
		await expect(account(tab, 'Ada Moor')).toContainText('Reception');
		await expect(tab.getByRole('alertdialog')).toHaveCount(0);
	}
});

test('typed text stays while the role is away, and is saved once the role is back', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: `/rooms/${room?.id}/edit`, person: '4' });
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	await write(named(page), 'Attic');
	await Effect.runPromise(demo.makeMember('4'));
	await returnToTab(page);
	await expect(account(page, 'Delphine Ashdown')).toContainText('Member');
	await expect(named(page)).toHaveValue('Attic');
	await Effect.runPromise(demo.changePerson('4', { role: 'office' }));
	await returnToTab(page);
	await expect(account(page, 'Delphine Ashdown')).toContainText('Office');
	await expect(named(page)).toHaveValue('Attic');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByText('Attic saved')).toBeVisible();
});

test('a save that was refused without the role goes through once the role is back', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { path: `/rooms/${room?.id}/edit`, person: '4' });
	await expect(page.getByText('No unsaved changes')).toBeVisible();
	await write(named(page), 'Attic');
	await Effect.runPromise(demo.makeMember('4'));
	const save = page.getByRole('button', { name: 'Save', exact: true });
	const refusal = page.getByText('You do not have the right to do this.');
	await save.click();
	await expect(account(page, 'Delphine Ashdown')).toContainText('Member');
	await expect(refusal).toBeVisible();
	await expect(save).toHaveCount(0);
	await Effect.runPromise(demo.changePerson('4', { role: 'office' }));
	await returnToTab(page);
	await expect(refusal).toHaveCount(0);
	await expect(named(page)).toHaveValue('Attic');
	await save.click();
	await expect(page.getByText('Attic saved')).toBeVisible();
});

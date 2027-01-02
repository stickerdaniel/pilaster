import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { DIST } from '../src/testing/dist.ts';
import {
	codeWith,
	drawn,
	firstFocus,
	holdFrames,
	leaveAndReturn,
	open,
	openBoard,
	test
} from './demo.ts';

const ORIGIN = 'http://localhost';

const holdChoices = async (page: Page, fails = false) => {
	const gate = Promise.withResolvers<void>();
	const asked: string[] = [];
	let isBroken = fails;
	await page.route(codeWith('data-combobox-chips'), async (route) => {
		asked.push(route.request().url());
		if (isBroken) return route.abort();
		await gate.promise;
		return route.fallback();
	});
	return {
		asked,
		release: gate.resolve,
		repair: () => {
			isBroken = false;
		}
	};
};

const openGallery = async (page: Page, fails = false) => {
	await page.route(`${ORIGIN}/**`, (route) =>
		route.fulfill({ path: join(DIST, new URL(route.request().url()).pathname) })
	);
	const code = await holdChoices(page, fails);
	await page.goto(`${ORIGIN}/e2e/gallery.html`);
	const form = (name: string) => page.getByRole('region', { name, exact: true });
	const chooser = (name: string, within = 'Empty') =>
		form(within).getByRole('combobox', { name, exact: true });
	await expect(chooser('Shelf')).toBeVisible();
	return { ...code, form, chooser };
};

const arrived = (page: Page) =>
	expect(page.locator('[data-slot=combobox-trigger]:not([data-combobox-trigger])')).toHaveCount(0);

const PRESSES: Readonly<Record<string, (chooser: Locator) => Promise<void>>> = {
	'a click': (chooser) => chooser.click(),
	Enter: (chooser) => chooser.press('Enter'),
	Space: (chooser) => chooser.press('Space'),
	'the arrow down': (chooser) => chooser.press('ArrowDown')
};

for (const [name, press] of Object.entries(PRESSES)) {
	test(`${name} on a field before its code opens the choices once it is there`, async ({
		page
	}) => {
		const { chooser, release } = await openGallery(page);
		const shelf = chooser('Shelf');
		await press(shelf);
		await expect(shelf).toHaveAttribute('aria-expanded', 'true');
		await expect(page.getByRole('option')).toHaveCount(0);
		release();
		await expect(page.getByRole('option')).toHaveCount(3);
		await page.getByRole('option', { name: 'Reading room' }).click();
		await expect(shelf).toHaveText('Reading room');
		await expect(shelf).toBeFocused();
	});

	test(`${name} on the size of a page before its code opens the sizes once it is there`, async ({
		page,
		few
	}) => {
		const { asked, release } = await holdChoices(page);
		await open(page, few);
		await expect(page.getByRole('row')).toHaveCount(4);
		expect(asked).toEqual([]);
		const size = page.getByRole('combobox', { name: 'Rows per page' });
		await press(size);
		await expect(size).toHaveAttribute('aria-expanded', 'true');
		release();
		await page.getByRole('option', { name: '50' }).click();
		await expect(size).toHaveText('50');
	});
}

test('the choices that a key opened ahead of their code start at the chosen one', async ({
	page,
	few
}) => {
	const { release } = await holdChoices(page);
	await open(page, few);
	const size = page.getByRole('combobox', { name: 'Rows per page' });
	await size.press('Enter');
	await page.keyboard.press('ArrowDown');
	release();
	await expect(page.getByRole('option', { name: '50' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(size).toHaveText('50');
	await expect(size).toBeFocused();
});

test('a mouse that is down while the code arrives still opens the choices', async ({ page }) => {
	const { chooser, release } = await openGallery(page);
	await chooser('Cover').hover();
	await page.mouse.down();
	release();
	await arrived(page);
	await page.mouse.up();
	await expect(page.getByRole('option')).toHaveCount(2);
});

test('a person who types ahead of the code finds the record', async ({ page }) => {
	const { chooser, release } = await openGallery(page);
	const author = chooser('Author');
	await author.press('Enter');
	await page.keyboard.type('hugo fair');
	release();
	await expect(page.getByRole('combobox', { name: 'Search author' })).toHaveValue('hugo fair');
	await expect(page.getByRole('option')).toHaveText(['HFHugo Fairfax']);
	await page.keyboard.press('Enter');
	await expect(author).toHaveText('HFHugo Fairfax');
});

test('a first letter ahead of the code picks a choice of a closed field', async ({ page }) => {
	const { chooser, release } = await openGallery(page);
	const cover = chooser('Cover');
	await cover.focus();
	await page.keyboard.type('pa');
	release();
	await expect(cover).toHaveText('Paperback');
	await expect(cover).toBeFocused();
});

test('a tag that a person types ahead of the code is added', async ({ page }) => {
	const { chooser, form, release } = await openGallery(page);
	const tags = chooser('Tags (optional)');
	await tags.click();
	await page.keyboard.type('Night');
	await page.keyboard.press('Enter');
	release();
	await expect(form('Empty').getByRole('button', { name: 'Remove Night' })).toBeVisible();
	await expect(tags).toHaveValue('');
	await page.keyboard.type('Quiet');
	await expect(tags).toHaveValue('Quiet');
});

test('a person who types on while the code arrives has the letters in their order', async ({
	page
}) => {
	const { chooser, form, release } = await openGallery(page);
	const tags = chooser('Tags (optional)');
	await tags.click();
	await page.keyboard.type('Nig');
	const frames = await holdFrames(page);
	release();
	await expect(tags.and(page.locator('[data-combobox-input]'))).toBeFocused();
	await page.keyboard.type('ht');
	await page.keyboard.press('Enter');
	await frames.release();
	await expect(form('Empty').getByRole('button', { name: 'Remove Night' })).toBeVisible();
});

test('a person removes a tag ahead of the code', async ({ page }) => {
	const { form, release } = await openGallery(page);
	const remove = (name: string) => form('Filled').getByRole('button', { name: `Remove ${name}` });
	await remove('Slow').click();
	await expect(remove('Slow')).toHaveCount(0);
	release();
	await arrived(page);
	await expect(remove('Slow')).toHaveCount(0);
	await expect(remove('Harbour')).toBeVisible();
});

test('Escape takes a press ahead of the code back', async ({ page }) => {
	const { chooser, release } = await openGallery(page);
	const shelf = chooser('Shelf');
	await shelf.press('Enter');
	await shelf.press('Escape');
	await expect(shelf).toHaveAttribute('aria-expanded', 'false');
	release();
	await arrived(page);
	await expect(page.getByRole('option')).toHaveCount(0);
	await expect(shelf).toBeFocused();
});

test('the focus stays in a form while the code arrives, and a press there opens the choices', async ({
	page,
	few
}) => {
	const { release } = await holdChoices(page);
	await open(page, few, { path: '/bookings/new' });
	await firstFocus(page);
	const dialog = page.getByRole('dialog', { name: 'New booking' });
	const room = dialog.getByRole('combobox', { name: 'Room' });
	await room.focus();
	release();
	await arrived(page);
	await expect(room).toBeFocused();
	await room.press('Enter');
	await expect(page.getByRole('option').first()).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('option')).toHaveCount(0);
	await expect(dialog).toBeVisible();
	await expect(room).toBeFocused();
});

test('Enter right after a click opened a dialog opens its first choices', async ({ page }) => {
	await openBoard(page, '/outings/swim', 'e2e/school.html');
	const { release } = await holdChoices(page);
	const frames = await holdFrames(page);
	await page.getByRole('button', { name: 'Plan again', exact: true }).click();
	const kind = page.getByRole('combobox', { name: 'Kind' });
	await expect(kind).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(kind).toHaveAttribute('aria-expanded', 'true');
	await frames.release();
	await drawn(page);
	await expect(kind).toHaveAttribute('aria-expanded', 'true');
	release();
	await expect(page.getByRole('option', { name: 'A trip', exact: true })).toBeFocused();
});

for (const name of ['Shelf', 'Author'])
	test(`a press on "${name}" stays when the focus comes straight back`, async ({ page }) => {
		const { chooser, release } = await openGallery(page);
		await chooser(name).press('Enter');
		await leaveAndReturn(chooser(name));
		await drawn(page);
		await expect(chooser(name)).toHaveAttribute('aria-expanded', 'true');
		release();
		await expect(page.getByRole('option').first()).toBeVisible();
	});

test('a person who goes on with Tab ahead of the code finds the choices closed', async ({
	page
}) => {
	const { chooser, release } = await openGallery(page);
	const shelf = chooser('Shelf');
	await shelf.press('Enter');
	await page.keyboard.press('Tab');
	await expect(shelf).toHaveAttribute('aria-expanded', 'false');
	await drawn(page);
	await page.keyboard.press('Shift+Tab');
	await expect(shelf).toBeFocused();
	await expect(shelf).toHaveAttribute('aria-expanded', 'false');
	release();
	await arrived(page);
	await expect(page.getByRole('option')).toHaveCount(0);
	await expect(shelf).toBeFocused();
});

test('a person hears that the choices did not arrive and tries again', async ({
	page,
	browserName
}) => {
	const { chooser, repair, release } = await openGallery(page, true);
	release();
	const shelf = chooser('Shelf');
	const message = page.getByText('The choices did not arrive. Reload the page to try again.');
	await expect(message).toHaveCount(0);
	await shelf.click();
	await expect(message).toHaveRole('alert');
	repair();
	if (browserName === 'webkit') await page.reload();
	await shelf.press('Enter');
	await expect(page.getByRole('option')).toHaveCount(3);
	await expect(message).toHaveCount(0);
});

for (const width of [1440, 390])
	for (const colorScheme of ['light', 'dark'] as const)
		test(`a form looks the same before and after its code at ${width} px, ${colorScheme}`, async ({
			page
		}) => {
			await page.setViewportSize({ width, height: 900 });
			await page.emulateMedia({ colorScheme });
			const { release } = await openGallery(page);
			await expect(page.locator('[contenteditable=true]').first()).toBeVisible();
			await page.waitForLoadState('load');
			await page.addStyleTag({ content: '* { scrollbar-width: none !important }' });
			const places = () =>
				page.locator('section :is(button, input, [role=toolbar])').evaluateAll((controls) =>
					controls
						.map((control) => control.getBoundingClientRect())
						.filter(({ width }) => width > 0)
						.map(({ x, y, width, height }) => [x, y, width, height])
				);
			const shoot = () =>
				page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' });
			const before = { places: await places(), shot: await shoot() };
			release();
			await arrived(page);
			expect(await places()).toEqual(before.places);
			expect((await shoot()).equals(before.shot)).toBe(true);
		});

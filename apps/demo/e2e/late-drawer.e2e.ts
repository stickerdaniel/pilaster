import { expect, type Page } from '@playwright/test';
import {
	codeWith,
	drawn,
	firstFocus,
	loadsOf,
	open,
	openBoard,
	set,
	test,
	three,
	visit
} from './demo.ts';

const [booking] = three.bookings as [(typeof three.bookings)[number]];
const RECORD = `/bookings/${booking.id}`;
const requested = set.bookings.find(({ status }) => status === 'requested');
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SWITCH = '**/assets/language-switch-*.js';

const DRAWER = '--drawer-swipe-progress';

const holdDrawer = async (page: Page, fails = false) => {
	const gate = Promise.withResolvers<void>();
	const asked: string[] = [];
	await page.route(codeWith(DRAWER), async (route) => {
		asked.push(route.request().url());
		if (fails) return route.abort();
		await gate.promise;
		return route.fallback();
	});
	return { asked, release: gate.resolve };
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const drawer = (page: Page) => page.locator('[data-slot=drawer-content]');
const editOnPhone = async (page: Page) => {
	await button(page, 'More actions').click();
	await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
};
const reason = (page: Page) => page.getByRole('textbox', { name: 'Reason (optional)' });

test('a person at a wide window edits a record without the code of a drawer', async ({
	page,
	few
}) => {
	await page.setViewportSize(WIDE);
	const loads = loadsOf(page, DRAWER);
	const { settled } = await open(page, few, { path: RECORD });
	await settled();
	await button(page, 'Edit').click();
	await firstFocus(page);
	expect(loads).toEqual([]);
});

test('the drawer of a phone is on its way together with the form, which opens in it', async ({
	page,
	few
}) => {
	await page.setViewportSize(PHONE);
	const { asked, release } = await holdDrawer(page);
	const form = Promise.withResolvers<void>();
	await page.route('**/assets/record-*.js', async (route) => {
		await form.promise;
		await route.fallback();
	});
	await open(page, few, { path: RECORD });
	await expect.poll(() => asked.length).toBe(1);
	form.resolve();
	await editOnPhone(page);
	await expect(page).toHaveURL(/\/edit$/);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	release();
	await firstFocus(page);
	await expect(drawer(page)).toBeVisible();
});

test('a person on a phone saves a form whose drawer is lost', async ({ page, start }) => {
	await page.setViewportSize(PHONE);
	await holdDrawer(page, true);
	await open(page, await start(three), { path: RECORD });
	await editOnPhone(page);
	await firstFocus(page);
	await expect(drawer(page)).toHaveCount(0);
	await reason(page).fill('Choir');
	await button(page, 'Save').click();
	await expect(page.getByText(`${booking.code} saved`)).toBeVisible();
});

test('a form keeps its text when its window becomes narrow and the drawer comes later', async ({
	page,
	few
}) => {
	await page.setViewportSize(WIDE);
	const { asked, release } = await holdDrawer(page);
	await open(page, few, { path: `${RECORD}/edit` });
	await firstFocus(page);
	await reason(page).fill('Choir');
	await page.setViewportSize(PHONE);
	await expect.poll(() => asked.length).toBe(1);
	await expect(reason(page)).toHaveValue('Choir');
	release();
	await expect(drawer(page)).toBeVisible();
	await expect(reason(page)).toHaveValue('Choir');
});

const holdWidth = async (page: Page) => {
	await page.addInitScript(() => {
		const listen = MediaQueryList.prototype.addEventListener;
		const { promise, resolve } = Promise.withResolvers<void>();
		window.addEventListener('width told', () => resolve(), { once: true });
		MediaQueryList.prototype.addEventListener = function (
			this: MediaQueryList,
			type: string,
			tell: EventListener
		) {
			listen.call(this, type, (event) => void promise.then(() => tell.call(this, event)));
		};
	});
	return () => page.evaluate(() => void window.dispatchEvent(new Event('width told')));
};

test('a form moves into the drawer when the next form brought it before the form knew of the narrow window', async ({
	page,
	few
}) => {
	await page.setViewportSize(WIDE);
	const tellWidth = await holdWidth(page);
	const { asked, release } = await holdDrawer(page);
	const near = Promise.withResolvers<void>();
	await page.route('**/assets/tip-*.js', async (route) => {
		await near.promise;
		await route.fallback();
	});
	await open(page, few, { path: `${RECORD}/edit` });
	await firstFocus(page);
	await reason(page).fill('Choir');
	await page.setViewportSize(PHONE);
	near.resolve();
	await expect.poll(() => asked.length).toBe(1);
	const arrives = page.waitForResponse(asked[0] ?? '');
	release();
	await (await arrives).finished();
	await drawn(page);
	await tellWidth();
	await expect(drawer(page)).toBeVisible();
	await expect(reason(page)).toHaveValue('Choir');
});

test('only a form in three languages waits for their switch, and says it when it is lost', async ({
	page
}) => {
	const asked: string[] = [];
	await openBoard(page, '/orders/new');
	await firstFocus(page);
	await page.route(SWITCH, (route) => {
		asked.push(route.request().url());
		return route.abort();
	});
	await visit(page, '/orders/new');
	await firstFocus(page);
	expect(asked).toEqual([]);
	await visit(page, '/exhibits/new');
	await expect(page.getByRole('alert')).toHaveText('The form did not arrive. Load it again');
	expect(asked).not.toEqual([]);
	await page.unroute(SWITCH);
	await page.getByRole('link', { name: 'Load it again' }).click();
	await expect(page.getByRole('radiogroup', { name: 'Language' })).toBeVisible();
});

test('a person on a phone who goes back before the drawer is there sees no other dialog first', async ({
	page
}) => {
	await page.setViewportSize(PHONE);
	await openBoard(page, '/studios/s', 'e2e/studio.html');
	const { asked, release } = await holdDrawer(page);
	await visit(page, '/studios/s');
	await page.evaluate(() => window.started);
	await page.evaluate(() => window.house.change({ capacity: 4 }, 'reception'));
	await expect.poll(() => asked.length).toBe(1);
	const code = page.waitForResponse('**/assets/go-back-*.js');
	await page.getByRole('button', { name: /^Go back to this/ }).click();
	await code;
	await page.waitForTimeout(500);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	release();
	await firstFocus(page);
	await expect(drawer(page)).toBeVisible();
});

const surface = (page: Page, name: string) =>
	page.getByRole('dialog', { name: `${name} BK-${requested?.id}` });
const turnTo = async (page: Page, viewport: typeof WIDE) => {
	await page.setViewportSize(viewport);
	await expect(drawer(page)).toHaveCount(viewport === PHONE ? 1 : 0);
};
const escape = async (page: Page, name: string) => {
	await expect(surface(page, name).locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(surface(page, name)).toHaveCount(0);
};

test('a person gets back to their button when the drawer comes after they pressed it', async ({
	page,
	full
}) => {
	await page.setViewportSize(WIDE);
	const { asked, release } = await holdDrawer(page);
	const { settled } = await open(page, full, { path: `/bookings/${requested?.id}` });
	await settled();
	const confirm = button(page, 'Confirm');
	await page.setViewportSize(PHONE);
	await expect.poll(() => asked.length).toBe(1);
	await confirm.click();
	await expect(surface(page, 'Confirm').locator(':focus')).toHaveCount(1);
	await expect(drawer(page)).toHaveCount(0);
	release();
	await expect(drawer(page)).toBeVisible();
	await escape(page, 'Confirm');
	await expect(confirm).toBeFocused();
});

for (const { change, from, to } of [
	{ change: 'narrow', from: WIDE, to: PHONE },
	{ change: 'wide', from: PHONE, to: WIDE }
]) {
	test(`a person whose window becomes ${change} gets back to the button of each dialog`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(from);
		await open(page, full, { path: `/bookings/${requested?.id}` });
		await button(page, 'Confirm').click();
		await firstFocus(page);
		await turnTo(page, to);
		await escape(page, 'Confirm');
		await expect(button(page, 'Confirm')).toBeFocused();

		await button(page, 'Decline').click();
		await escape(page, 'Decline');
		await expect(button(page, 'Decline')).toBeFocused();

		await button(page, 'Decline').click();
		await page.getByLabel('Reason').fill('Choir');
		await button(page, 'Cancel').click();
		const question = page.getByRole('alertdialog');
		await expect(question.locator(':focus')).toHaveCount(1);
		await turnTo(page, from);
		await question.getByRole('button', { name: 'Keep editing' }).click();
		await expect(question).toHaveCount(0);
		await expect(surface(page, 'Decline').and(page.locator(':focus, :has(:focus)'))).toHaveCount(1);
		await button(page, 'Cancel').click();
		await question.getByRole('button', { name: 'Discard' }).click();
		await expect(surface(page, 'Decline')).toHaveCount(0);
		await expect(button(page, 'Decline')).toBeFocused();
	});

	test(`a person whose window becomes ${change} and turns back gets back to the menu of the row`, async ({
		page,
		full
	}) => {
		await page.setViewportSize(from);
		await open(page, full, { path: '/bookings' });
		const menu = button(page, `Actions for BK-${requested?.id}`);
		await menu.click();
		await page.getByRole('menuitem', { name: 'Confirm' }).click();
		await firstFocus(page);
		await turnTo(page, to);
		await turnTo(page, from);
		await escape(page, 'Confirm');
		await expect(menu).toBeFocused();
	});
}

test('a person who opens the search by its key gets back to where they were, not to its button', async ({
	page,
	full
}) => {
	const search = page.getByRole('dialog', { name: 'Search' });
	await page.setViewportSize(WIDE);
	await open(page, full, { path: `/bookings/${requested?.id}` });
	await button(page, 'Search everything').click();
	await expect(search.locator(':focus')).toHaveCount(1);
	await turnTo(page, PHONE);
	await expect(search.locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(search).toHaveCount(0);
	await expect(button(page, 'Search everything')).toBeFocused();

	await button(page, 'Decline').focus();
	await page.keyboard.press('ControlOrMeta+k');
	await expect(search.locator(':focus')).toHaveCount(1);
	await page.keyboard.press('Escape');
	await expect(search).toHaveCount(0);
	await expect(button(page, 'Decline')).toBeFocused();
});

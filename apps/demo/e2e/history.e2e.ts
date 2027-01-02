import { expect, type Page } from '@playwright/test';
import * as Effect from 'effect/Effect';
import { account, open, set, test, write } from './demo.ts';

const few = { ...set, bookings: set.bookings.slice(0, 8) };
const [first, second] = few.bookings;
const [room] = set.rooms;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const forms = (page: Page) => page.getByRole('dialog', { name: /^(New|Edit) / });
const reason = (page: Page) => page.getByLabel('Reason');
const sidebar = (page: Page, name: string) =>
	page
		.getByRole('navigation', { name: 'Menu', includeHidden: true })
		.getByRole('link', { name: new RegExp(`^${name}( \\S+ waiting)?$`), includeHidden: true });
const jump = (page: Page, steps: number) => page.evaluate((by) => history.go(by), steps);

const editFromList = async (page: Page, name: string) => {
	await page.getByRole('link', { name, exact: true }).click();
	await expect(heading(page)).toHaveText(name);
	await button(page, 'Edit').click();
	await expect(forms(page)).toHaveAccessibleName(`Edit ${name}`);
};

test('a jump from one edit form to another opens the form of the address and saves there', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo);
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await editFromList(page, second?.code ?? '');
	await jump(page, -3);
	await expect(page).toHaveURL(new RegExp(`/bookings/${first?.id}/edit$`));
	await expect(heading(page)).toHaveText(first?.code ?? '');
	await expect(forms(page)).toHaveAccessibleName(`Edit ${first?.code}`);
	await expect(reason(page)).toHaveValue(first?.reason ?? '');
	await write(reason(page), 'Meant for the first');
	await button(page, 'Save').click();
	await expect(page.getByText(`${first?.code} saved`)).toBeVisible();
	const saved = await Effect.runPromise(
		Effect.forEach([first, second], (booking) =>
			demo.client.BookingRecord({ bookingId: booking?.id ?? '' })
		)
	);
	expect(saved.map((booking) => booking?.reason)).toEqual(['Meant for the first', second?.reason]);
});

test('a jump asks before typed text is lost, in the first form and in the next', async ({
	page,
	start
}) => {
	await open(page, await start(few));
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await editFromList(page, second?.code ?? '');
	await write(reason(page), 'First text');
	await jump(page, -3);
	await button(page, 'Discard').click();
	await expect(forms(page)).toHaveAccessibleName(`Edit ${first?.code}`);
	await expect(reason(page)).toHaveValue(first?.reason ?? '');
	await write(reason(page), 'Second text');
	await page.goBack();
	await expect(page.getByRole('alertdialog')).toBeVisible();
	await button(page, 'Keep editing').click();
	await expect(reason(page)).toHaveValue('Second text');
});

test('a jump from an edit form to a new booking opens an empty form that asks as well', async ({
	page,
	start
}) => {
	await open(page, await start(few));
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await button(page, 'New booking').click();
	await expect(forms(page)).toHaveAccessibleName('New booking');
	await jump(page, -2);
	await expect(forms(page)).toHaveAccessibleName(`Edit ${first?.code}`);
	await write(reason(page), 'Meant for the first');
	await jump(page, 2);
	await button(page, 'Discard').click();
	await expect(forms(page)).toHaveAccessibleName('New booking');
	await expect(reason(page)).toHaveValue('');
	await expect(button(page, 'Create booking')).toBeVisible();
	await write(reason(page), 'Meant for the new one');
	await page.goBack();
	await expect(page.getByRole('alertdialog')).toBeVisible();
});

test('a jump from the form of a room to the one of a booking changes the booking', async ({
	page,
	start
}) => {
	await open(page, await start(few));
	await editFromList(page, first?.code ?? '');
	await sidebar(page, 'Rooms').click();
	await editFromList(page, room?.name ?? '');
	await jump(page, -3);
	await expect(forms(page)).toHaveAccessibleName(`Edit ${first?.code}`);
	await expect(reason(page)).toHaveValue(first?.reason ?? '');
	await expect(page.getByLabel('Capacity')).toHaveCount(0);
});

test('a reload opens no form on an answer from before the right was gone', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo, { person: '4' });
	await button(page, 'New booking').click();
	await expect(forms(page)).toBeVisible();
	await sidebar(page, 'Bookings').evaluate((link: HTMLElement) => link.click());
	await expect(forms(page)).toHaveCount(0);
	await page.goBack();
	await expect(forms(page)).toBeVisible();
	await Effect.runPromise(demo.makeMember('4'));
	await page.reload();
	await expect(page).toHaveURL(/\/bookings$/);
	await expect(button(page, 'New booking')).toHaveCount(0);
	await expect(forms(page)).toHaveCount(0);
});

test('a reload opens no form for a booking that is gone, and one for a booking that is there', async ({
	page,
	start
}) => {
	const demo = await start(few);
	await open(page, demo);
	await editFromList(page, second?.code ?? '');
	await sidebar(page, 'Bookings').click();
	await expect(heading(page)).toHaveText('Bookings');
	await page.goBack();
	await expect(forms(page)).toBeVisible();
	await page.reload();
	await expect(forms(page)).toHaveAccessibleName(`Edit ${second?.code}`);
	const { id: bookingId = '', roomId = '' } = second ?? {};
	await Effect.runPromise(demo.client.RemoveBooking({ bookingId, roomId }));
	await page.reload();
	await expect(page.getByText('Removed', { exact: true }).first()).toBeVisible();
	await expect(forms(page)).toHaveCount(0);
});

const SPOKEN = 'spoken';
const listen = (page: Page) =>
	page.addInitScript((SPOKEN) => {
		const spoken: string[] = [];
		Reflect.set(window, SPOKEN, spoken);
		new MutationObserver((changes) => {
			for (const { target } of changes)
				if (target.parentElement?.matches('[aria-live]')) spoken.push(target.textContent ?? '');
		}).observe(document, { subtree: true, characterData: true });
	}, SPOKEN);
const takeSpoken = (page: Page): Promise<string[]> =>
	page.evaluate((SPOKEN) => Reflect.get(window, SPOKEN).splice(0), SPOKEN);

test('a screen reader speaks the title of each page that opens without taking the focus', async ({
	page,
	start
}) => {
	await listen(page);
	await open(page, await start(few), { path: '/rooms' });
	await page.getByRole('link', { name: room?.name, exact: true }).click();
	await expect(heading(page)).toBeFocused();
	await sidebar(page, 'Bookings').focus();
	await takeSpoken(page);
	await page.goBack();
	await expect(heading(page)).toHaveText('Rooms');
	await expect(sidebar(page, 'Bookings')).toBeFocused();
	expect(await takeSpoken(page)).toEqual(['Rooms']);

	await page.setViewportSize({ width: 390, height: 800 });
	await button(page, 'Open sidebar').click();
	await page
		.getByRole('dialog')
		.getByRole('link', { name: /^Bookings( \S+ waiting)?$/ })
		.click();
	await expect(heading(page)).toHaveText('Bookings');
	await expect(button(page, 'Open sidebar')).toBeFocused();
	expect(await takeSpoken(page)).toEqual(['Bookings']);
});

const walk = (page: Page, moves: number) =>
	page.evaluate(async (moves) => {
		const links = [...document.querySelectorAll<HTMLElement>('nav[aria-label=Menu] a')];
		for (let step = 0; step < moves; step += 1) {
			const link = links.at((step + 1) % links.length);
			const title = [...(link?.childNodes ?? [])].find((node) => node.textContent)?.textContent;
			link?.click();
			while (!document.title.startsWith(`${title} - `)) await new Promise(requestAnimationFrame);
		}
	}, moves);

const goesBack = async (page: Page) => {
	const from = await page.evaluate(() => {
		setTimeout(() => history.back());
		return JSON.stringify(history.state);
	});
	await page.waitForFunction(
		(from) =>
			location.href === 'about:blank' ||
			(history.state !== null &&
				JSON.stringify(history.state) !== from &&
				(document.querySelector('h1') !== null ||
					document.body.innerText.includes('This page does not exist.'))),
		from
	);
	return page.url() !== 'about:blank';
};

for (const reloaded of [false, true])
	test(`after 60 moves and a sign-out${reloaded ? ' that a reload cuts short' : ''}, the next person starts at once and finds nothing of the first`, async ({
		page,
		start
	}) => {
		const [leaver, next] = ['4', '9'].map((id) => set.persons.find((person) => person.id === id));
		const others = few.bookings.filter(({ personId }) => personId !== next?.id);
		const secrets = [leaver?.name ?? '', ...others.flatMap(({ code, reason }) => [code, reason])];
		const left = async () => {
			const kept = await page.evaluate(() =>
				JSON.stringify([
					history.state,
					{ ...localStorage },
					{ ...sessionStorage },
					document.body.innerText,
					document.title
				])
			);
			return secrets.filter((secret) => secret !== '' && kept.includes(secret));
		};
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await open(page, await start(few), { person: leaver?.id ?? '' });
		await expect(page.locator('tbody a').first()).toHaveText(first?.code ?? '');
		await walk(page, 60);
		await sidebar(page, 'Bookings').click();
		await editFromList(page, first?.code ?? '');
		await sidebar(page, 'Bookings').click();
		await page.getByLabel('Search bookings').fill('ashdown');
		await expect(page).toHaveURL(/search=ashdown/);
		await expect(page.locator('tbody a').first()).toBeVisible();
		expect(await left()).toContain(leaver?.name);

		await account(page).click();
		await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
		await Promise.all([
			reloaded && page.waitForEvent('load'),
			page.evaluate((reloaded) => {
				document.querySelector<HTMLElement>('a[href="/sign-out"]')?.click();
				if (reloaded) location.reload();
			}, reloaded)
		]);
		const signIn = page.getByRole('alertdialog', { name: 'Sign in' });
		await expect(signIn).toBeVisible();
		await expect(page).toHaveURL(({ pathname }) => pathname === '/');
		expect(await left()).toEqual([]);
		await signIn.getByRole('combobox', { name: 'Person' }).click();
		await page.getByRole('option', { name: next?.name ?? '' }).click();
		await button(page, `Sign in as ${next?.name}`).click();
		await expect(heading(page)).toHaveText('Dashboard', { timeout: 2000 });
		await expect(signIn).toHaveCount(0);

		const length = await page.evaluate(() => history.length);
		expect(length).toBeGreaterThan(45);
		for (let seen = 1; seen < length && (await goesBack(page)); seen += 1)
			expect({ seen, left: await left() }).toEqual({ seen, left: [] });
	});

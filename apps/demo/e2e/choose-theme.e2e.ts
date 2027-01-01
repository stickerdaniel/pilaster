import { expect, type Locator, type Page } from '@playwright/test';
import { account, drawn, open, openBoard, signOut, test } from './demo.ts';
import { firstPixel } from './first-pixel.ts';
import { underPolicyOfDocs } from './policy.ts';

const SCRIPT = '**/assets/index-*.js';
const STYLES = '**/assets/index-*.css';

const menu = (page: Page) => page.getByRole('menu');
const choice = (page: Page, name: 'Light' | 'Dark' | 'System') =>
	page.getByRole('group', { name: 'Theme' }).getByRole('menuitemradio', { name, exact: true });
const inSheet = (page: Page) =>
	page.getByRole('dialog', { name: 'Sidebar' }).locator('button[aria-haspopup="menu"]');

const expectDark = (page: Page) => expect.poll(() => firstPixel(page)).toBeLessThan(60);
const expectLight = (page: Page) => expect.poll(() => firstPixel(page)).toBeGreaterThan(200);

const scrollbars = (page: Page) =>
	page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);

const choose = async (page: Page, name: 'Light' | 'Dark' | 'System') => {
	await account(page).click();
	await choice(page, name).click();
	await expect(choice(page, name)).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
};

test('a screen reader reads the three themes as one group, and which of them is chosen', async ({
	page,
	few
}) => {
	await open(page, few);
	await account(page).click();
	await expect(menu(page)).toMatchAriaSnapshot(
		[
			'- menu:',
			'  - menuitem "Keys"',
			'  - separator',
			'  - group "Theme":',
			'    - text: Theme',
			'    - menuitemradio "Light"',
			'    - menuitemradio "Dark"',
			'    - menuitemradio "System" [checked]',
			'  - separator',
			'  - menuitem "Sign out"'
		].join('\n')
	);
});

for (const [where, start] of [
	['the wide menu', async (page: Page) => account(page)],
	[
		'the narrow menu',
		async (page: Page) => {
			await page.getByRole('button', { name: 'Toggle sidebar' }).click();
			return account(page);
		}
	],
	[
		'the menu on a phone',
		async (page: Page) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await page.getByRole('button', { name: 'Open sidebar' }).click();
			return inSheet(page);
		}
	]
] as const satisfies ReadonlyArray<readonly [string, (page: Page) => Promise<Locator>]>)
	test(`a person chooses dark and the system again in ${where}, which stays open`, async ({
		page,
		few
	}) => {
		await page.emulateMedia({ colorScheme: 'light' });
		await open(page, few);
		await (await start(page)).click();
		await expectLight(page);
		await choice(page, 'Dark').click();
		await expectDark(page);
		await expect(choice(page, 'Dark')).toBeChecked();
		await expect(choice(page, 'System')).not.toBeChecked();
		await choice(page, 'System').click();
		await expectLight(page);
		await expect(choice(page, 'System')).toBeChecked();
		await expect(choice(page, 'Dark')).not.toBeChecked();
	});

test('a person chooses with the keyboard alone, and Escape leads back to the name', async ({
	page,
	few
}) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, few);
	await account(page).focus();
	await page.keyboard.press('ArrowUp');
	await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(choice(page, 'System')).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await expect(choice(page, 'Dark')).toBeFocused();
	await page.keyboard.press('Enter');
	await expectDark(page);
	await expect(choice(page, 'Dark')).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('Space');
	await expectLight(page);
	await expect(choice(page, 'Light')).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
	await expect(account(page)).toBeFocused();
});

for (const [width, height] of [
	[320, 568],
	[390, 844],
	[320, 256]
] as const)
	test(`a finger hits each entry on a screen of ${width} by ${height} px`, async ({
		page,
		few
	}) => {
		await page.setViewportSize({ width, height });
		await open(page, few);
		await page.getByRole('button', { name: 'Open sidebar' }).click();
		await inSheet(page).click();
		await expect(menu(page)).toBeInViewport({ ratio: 1 });
		const entries = menu(page).locator('[role^=menuitem]');
		await expect(entries).toHaveCount(5);
		for (const entry of await entries.all()) {
			await entry.scrollIntoViewIfNeeded();
			await expect(entry).toBeInViewport({ ratio: 1 });
			expect((await entry.boundingBox())?.height).toBeGreaterThanOrEqual(40);
		}
	});

test('the other tab follows the choice, also in its open menu', async ({ page, context, few }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, few);
	const other = await context.newPage();
	await other.emulateMedia({ colorScheme: 'light' });
	await other.goto(page.url());
	await account(other).click();
	await expect(choice(other, 'System')).toBeChecked();
	await expectLight(other);
	await choose(page, 'Dark');
	await expect(choice(other, 'Dark')).toBeChecked();
	await expectDark(other);
	await choose(page, 'System');
	await expect(choice(other, 'System')).toBeChecked();
	await expectLight(other);
});

test('a chosen theme stays when the device changes, and "System" follows the device again', async ({
	page,
	few
}) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, few);
	await choose(page, 'Light');
	await page.emulateMedia({ colorScheme: 'dark' });
	await drawn(page);
	expect(await firstPixel(page)).toBeGreaterThan(200);
	expect(await scrollbars(page)).toBe('light');
	await choose(page, 'System');
	await expectDark(page);
	expect(await scrollbars(page)).toBe('dark');
	await page.emulateMedia({ colorScheme: 'light' });
	await expectLight(page);
	expect(await scrollbars(page)).toBe('light');
});

test('the sign-in page and the next person at this browser have the chosen theme', async ({
	page,
	full
}) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, full);
	await choose(page, 'Dark');
	await signOut(page);
	const signIn = page.getByRole('alertdialog', { name: 'Sign in' });
	await expect(signIn).toBeVisible();
	await page.reload();
	await expect(signIn).toBeVisible();
	await expectDark(page);
	await signIn.getByRole('combobox', { name: 'Person' }).click();
	await page.getByRole('option').last().click();
	await signIn.getByRole('button', { name: /^Sign in as/ }).click();
	await expect(signIn).toHaveCount(0);
	await expectDark(page);
	await account(page).click();
	await expect(choice(page, 'Dark')).toBeChecked();
});

for (const [device, name, expectColor] of [
	['light', 'Dark', expectDark],
	['dark', 'Light', expectLight]
] as const)
	for (const [what, hold] of [
		[
			'waits for the app',
			(page: Page) =>
				page.route(SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }))
		],
		[
			'waits for the app and its styles',
			async (page: Page) => {
				await page.route(SCRIPT, (route) =>
					route.fulfill({ contentType: 'text/javascript', body: '' })
				);
				await page.route(STYLES, (route) => route.fulfill({ contentType: 'text/css', body: '' }));
			}
		],
		[
			'says that the app did not arrive',
			(page: Page) => page.route(SCRIPT, (route) => route.abort())
		]
	] as const)
		test(`a page on a ${device} device that ${what} has the chosen theme "${name}"`, async ({
			page,
			few
		}) => {
			await page.emulateMedia({ colorScheme: device });
			await open(page, few);
			await choose(page, name);
			await hold(page);
			await page.reload();
			if (what.startsWith('says')) await expect(page.getByRole('alert')).toBeVisible();
			await drawn(page);
			await expectColor(page);
		});

test('the policy of the docs lets a page have the chosen theme before its app arrives', async ({
	page,
	few
}) => {
	const notAllowed = await underPolicyOfDocs(page, few.url);
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, few);
	await choose(page, 'Dark');
	await page.route(SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
	await page.reload();
	await drawn(page);
	expect(notAllowed).toEqual([]);
	await expectDark(page);
});

test('a page with a chosen theme shows the other one in no frame while it loads', async ({
	page,
	few
}) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, few);
	await choose(page, 'Dark');
	await page.addInitScript(() => {
		const frames = new Set<string>();
		Object.assign(window, { frames });
		const look = () => {
			const root = document.documentElement;
			frames.add(
				`${getComputedStyle(root).colorScheme} ${root.classList.contains('dark') ? 'dark' : 'light'}`
			);
			requestAnimationFrame(look);
		};
		requestAnimationFrame(look);
	});
	await page.reload();
	await expect(page.getByRole('row')).toHaveCount(4);
	await drawn(page);
	expect(await page.evaluate(() => Array.from(Reflect.get(window, 'frames')))).toEqual([
		'dark dark'
	]);
});

test('a browser that blocks the data of the site keeps the choice for the tab, and starts with the device', async ({
	page,
	few
}) => {
	const mistakes: string[] = [];
	page.on('pageerror', ({ message }) => mistakes.push(message));
	await page.addInitScript(() =>
		Object.defineProperty(window, 'localStorage', {
			get: () => {
				throw new DOMException('Access is denied for this document.', 'SecurityError');
			}
		})
	);
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.route(SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body: '' }), {
		times: 1
	});
	await page.goto(`${few.url}/bookings`);
	await expectDark(page);
	await page.reload();
	await page.getByRole('combobox', { name: 'Person' }).click();
	await page.getByRole('option').first().click();
	await page.getByRole('button', { name: /^Sign in as/ }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Bookings' })).toBeVisible();
	await choose(page, 'Light');
	await expectLight(page);
	await account(page).click();
	await expect(choice(page, 'Light')).toBeChecked();
	expect(mistakes).toEqual([]);
});

test('a person chooses the theme in a panel that asks for no sign-in', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await openBoard(page, '/sign-out', 'e2e/no-sign-in.html');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guests');
	await choose(page, 'Dark');
	await expectDark(page);
});

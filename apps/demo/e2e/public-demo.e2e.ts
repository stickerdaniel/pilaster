import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { build, preview, type Plugin } from 'vite';
import { publish } from '../../public-demo/site.ts';
import { test as onTestDay } from './day.ts';
import { signOut } from './demo.ts';
import { catchPickers } from './picker.ts';

const ROOT = join(import.meta.dirname, '../../..');
const APP = join(ROOT, 'apps/public-demo');

const headersIn = (text: string) =>
	text
		.trim()
		.split('\n\n')
		.map((rule) => {
			const [path = '', ...lines] = rule.split('\n');
			return { path, headers: lines.map((line) => line.trim().split(/: (.*)/, 2)) };
		});

const sends = (rules: ReturnType<typeof headersIn>): Plugin => ({
	name: 'headers',
	configurePreviewServer: ({ middlewares }) =>
		void middlewares.use(({ url = '' }, answer, next) => {
			for (const { path, headers } of rules)
				if (path === url || (path.endsWith('*') && url.startsWith(path.slice(0, -1))))
					for (const [name = '', value = ''] of headers) answer.setHeader(name, value);
			next();
		})
});

const test = onTestDay.extend<object, { address: string }>({
	address: [
		async ({}, use) => {
			const site = await mkdtemp(join(tmpdir(), 'public-demo-'));
			const options = { root: APP, logLevel: 'warn' } as const;
			await build({ ...options, build: { outDir: join(site, 'demo'), emptyOutDir: true } });
			await publish(site);
			const server = await preview({
				...options,
				base: '/',
				build: { outDir: site },
				plugins: [sends(headersIn(await readFile(join(site, '_headers'), 'utf8')))],
				preview: { host: '127.0.0.1', port: 0 }
			});
			await use(`${server.resolvedUrls?.local[0] ?? ''}demo/`);
			await server.close();
			await rm(site, { recursive: true });
		},
		{ scope: 'worker' }
	]
});

const shop = (page: Page) => page.locator('#app');
const bar = (page: Page) => page.locator('body > header');
const heading = (page: Page, name: string) =>
	page.getByRole('heading', { level: 1, name, exact: true });
const inMenu = (page: Page, name: string) =>
	page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name, exact: true });
const rows = (page: Page) => shop(page).locator('tbody').getByRole('row');

const open = async (page: Page, address: string, path = '') => {
	const asked: string[] = [];
	page.on('request', (request) => {
		const { href, protocol } = new URL(request.url());
		if (protocol === 'data:' || href.startsWith(`${address}assets/`)) return;
		if (!request.isNavigationRequest()) asked.push(href);
	});
	page.on('console', (message) => {
		if (/content.security.policy/i.test(message.text())) asked.push(message.text());
	});
	await page.goto(`${address}${path}`);
	return asked;
};

const openInBar = async (page: Page, name: string) => {
	await bar(page).getByRole('button', { name, exact: true }).click();
	const popup = page.getByRole('dialog', { name, exact: true });
	await expect(popup).toBeVisible();
	return popup;
};

const openFeature = async (page: Page, title: string) => {
	const features = await openInBar(page, 'Features');
	await features.getByRole('link', { name: title }).click();
	await expect(features).toBeHidden();
};

const isGrace = async (page: Page) => {
	await expect(page.locator('#sidebar')).toContainText('Grace');
	await expect(heading(page, 'Products')).toBeVisible();
	await expect(rows(page)).toHaveCount(12);
	await expect(inMenu(page, 'Coupons')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Import products' })).toHaveCount(0);
};

test('a visitor saves, exports and imports a product, and no request leaves the browser', async ({
	page,
	address,
	browserName
}) => {
	await catchPickers(page, browserName);
	const asked = await open(page, address);
	await expect(heading(page, 'Sales')).toBeVisible();
	await expect(page.getByText('€48,253.50').first()).toBeVisible();
	await inMenu(page, 'Products').click();
	await expect(rows(page)).toHaveCount(12);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Export 12 products' }).click()
	]);
	const saved = await readFile(await download.path(), 'utf8');
	await page.getByRole('link', { name: 'Import products' }).click();
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Choose file' }).click()
	]);
	const buffer = Buffer.from(saved.replace('"119"', '"125"'));
	await chooser.setFiles({ name: 'products.csv', mimeType: 'text/csv', buffer });
	await page.getByRole('button', { name: 'Check 12 rows' }).click();
	await page.getByRole('radio', { name: 'Change them' }).click();
	await page.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
	await expect(rows(page).filter({ hasText: 'Desk lamp' })).toContainText('€125.00');
	await page.reload();
	await expect(rows(page).filter({ hasText: 'Desk lamp' })).toContainText('€119.00');
	expect(asked).toEqual([]);
});

test('the browser refuses each request that the page or its worker sends', async ({
	page,
	address
}) => {
	const answer = await page.goto(address);
	await expect(page.getByText('€48,253.50').first()).toBeVisible();
	expect(answer?.headers()['content-security-policy']?.split('; ')).toEqual([
		"default-src 'none'",
		expect.stringMatching(/^script-src 'self' 'sha256-[^' ]+'$/),
		"style-src 'self'",
		"font-src 'self'",
		"style-src-attr 'unsafe-inline'",
		"img-src 'self' blob: data:",
		"worker-src 'self'",
		"frame-ancestors 'none'",
		"base-uri 'none'",
		"form-action 'none'"
	]);
	const send = (url: string) =>
		fetch(url).then(
			() => 'sent',
			() => 'refused'
		);
	expect(await page.evaluate(send, address)).toBe('refused');
	const [worker] = page.workers();
	expect(await worker?.evaluate(send, address)).toBe('refused');
});

test('a browser keeps the files that the page names, and asks for all else again', async ({
	request,
	address
}) => {
	const read = async (file: string) => {
		const answer = await request.get(new URL(file, address).href);
		return { text: await answer.text(), keeps: answer.headers()['cache-control'] ?? '' };
	};
	const page = await read(address);
	expect(page.keeps).not.toContain('immutable');
	const named = [...page.text.matchAll(/(?:src|href)="([^"]+\/assets\/[^"]+)"/g)].map(
		([, file = '']) => file
	);
	const later = new Set<string>();
	expect(named.length).toBeGreaterThan(5);
	for (const file of named) {
		const { text, keeps } = await read(file);
		expect(keeps, file).toContain('immutable');
		for (const [, name] of text.matchAll(/["`]\.\/([\w.-]+\.js)["`]/g))
			later.add(`/demo/assets/${name}`);
	}
	const unnamed = [...later].filter((file) => !named.includes(file));
	expect(unnamed.length).toBeGreaterThan(5);
	for (const file of unnamed.slice(0, 5))
		expect((await read(file)).keeps, file).not.toContain('immutable');
});

test('an address outside the demo leads into it', async ({ page, address }) => {
	await page.goto(new URL('/elsewhere', address).href);
	await expect(heading(page, 'Sales')).toBeVisible();
	expect(page.url()).toContain(address);
});

test('the worker sends itself no message, because Safari can crash on one during a reload', async ({
	page,
	address
}) => {
	await open(page, address);
	await expect(page.getByText('€48,253.50').first()).toBeVisible();
	const [worker] = page.workers();
	await worker?.evaluate(() => {
		const { postMessage } = MessagePort.prototype;
		Object.assign(globalThis, { toItself: 0, answers: 0 });
		MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown) {
			const name = message === 0 ? 'toItself' : 'answers';
			Object.assign(globalThis, { [name]: Reflect.get(globalThis, name) + 1 });
			postMessage.call(this, message);
		};
	});
	await inMenu(page, 'Products').click();
	await expect(rows(page)).toHaveCount(12);
	const sent = await worker?.evaluate(() => ({
		toItself: Reflect.get(globalThis, 'toItself'),
		hasAnswered: Reflect.get(globalThis, 'answers') > 0
	}));
	expect(sent).toEqual({ toItself: 0, hasAnswered: true });
});

test('a visitor signs in as the second person, in every tab', async ({
	page,
	address,
	context
}) => {
	await open(page, address, 'coupons');
	await expect(rows(page)).toHaveCount(2);
	const other = await context.newPage();
	await open(other, address, 'products');
	await expect(rows(other)).toHaveCount(12);
	await signOut(page);
	await page.getByLabel('Email').fill('grace@example.com');
	await page.getByLabel('Password', { exact: true }).fill('hopper');
	await page.getByRole('button', { name: 'Sign in' }).click();
	for (const tab of [page, other]) {
		await expect(tab.locator('#sidebar')).toContainText('Grace');
		await expect(inMenu(tab, 'Products')).toBeVisible();
		await expect(inMenu(tab, 'Coupons')).toHaveCount(0);
		await inMenu(tab, 'Products').click();
		await expect(rows(tab)).toHaveCount(12);
	}
});

const does: Record<string, (page: Page) => Promise<unknown>> = {
	'Search, filter and sort': async (page) => {
		await expect(heading(page, 'Orders')).toBeVisible();
		await expect(shop(page).getByRole('searchbox')).toBeVisible();
		await expect(shop(page).getByRole('combobox', { name: 'Payment' })).toBeVisible();
		await expect(shop(page).getByRole('button', { name: 'Total', exact: true })).toBeVisible();
	},
	'Change a value in the list': async (page) => {
		await expect(heading(page, 'Products')).toBeVisible();
		const price = rows(page).filter({ hasText: 'Desk lamp' }).locator('[data-cell="price"]');
		await expect(price).toHaveText('€119.00');
		await price.press('Enter');
		await page.keyboard.type('121');
		await page.keyboard.press('Enter');
		await expect(price).toHaveText('€121.00');
		await page.keyboard.press('Escape');
	},
	'The history of a record': async (page) => {
		await expect(heading(page, 'Desk lamp')).toBeVisible();
		const history = shop(page).getByRole('heading', { name: 'History' });
		await expect(history).toBeInViewport();
		await expect(shop(page).getByText('Go back to this').first()).toBeVisible();
	},
	'Archive and restore': async (page) => {
		await expect(heading(page, 'Customers')).toBeVisible();
		await expect(shop(page).getByRole('link', { name: 'Archived 0' })).toBeVisible();
		await shop(page).getByRole('button', { name: 'Actions for Elin Berg' }).click();
		await expect(page.getByRole('menuitem', { name: 'Archive' })).toBeVisible();
		await page.keyboard.press('Escape');
	},
	'One action on many records': async (page) => {
		await expect(heading(page, 'Orders')).toBeVisible();
		for (const row of [0, 1]) await rows(page).nth(row).getByRole('checkbox').click();
		await shop(page).getByRole('button', { name: 'Actions for 2 selected orders' }).click();
		await expect(page.getByRole('menuitem', { name: 'Ship 2 orders' })).toBeVisible();
		await page.keyboard.press('Escape');
	},
	'A list for one task': async (page) => {
		await expect(heading(page, 'To ship')).toBeVisible();
		await expect(shop(page).getByText('Paid, and still in the warehouse.')).toBeVisible();
	},
	'Import a file': async (page) => {
		await expect(heading(page, 'Import products')).toBeVisible();
		await expect(shop(page).getByRole('button', { name: 'Choose file' })).toBeVisible();
	},
	'Export a list': async (page) => {
		await expect(heading(page, 'Products')).toBeVisible();
		await expect(shop(page).getByRole('button', { name: 'Export 12 products' })).toBeVisible();
	},
	'Goals, sums and trends': async (page) => {
		await expect(heading(page, 'Sales')).toBeVisible();
		await expect(shop(page).getByText('of €50,000.00')).toBeVisible();
		await expect(shop(page).getByRole('heading', { name: 'Income over time' })).toBeVisible();
	},
	'Numbers in each row': async (page) => {
		await expect(heading(page, 'Products')).toBeVisible();
		await expect(rows(page).getByText(/orders in 7 days/)).toHaveCount(12);
	},
	'Numbers on a record': async (page) => {
		await expect(heading(page, 'Desk lamp')).toBeVisible();
		const income = shop(page).getByRole('heading', { name: 'Income over time' });
		await expect(income).toBeInViewport();
	},
	'The rights of a second person': isGrace
};

test('each entry of Features opens a page that does what the entry names', async ({
	page,
	address
}) => {
	const asked = await open(page, address);
	const features = await openInBar(page, 'Features');
	const links = features.locator('a[href^="/demo/"]');
	const titles = await links.locator('span:first-child').allTextContents();
	expect(titles.toSorted()).toEqual(Object.keys(does).toSorted());
	await page.keyboard.press('Escape');
	for (const title of titles)
		await test.step(title, async () => {
			await openFeature(page, title);
			await does[title]?.(page);
		});
	await openFeature(page, 'Goals, sums and trends');
	await expect(page.locator('#sidebar')).toContainText('Ada');
	expect(asked).toEqual([]);
});

const WAYS_IN: Record<string, (page: Page, lamp: Locator) => Promise<void>> = {
	'Enter on the cell': async (page, lamp) => {
		await page.keyboard.press('Escape');
		await expect(lamp.locator('[data-cell="stock"]')).toBeFocused();
		await lamp.locator('[data-cell="price"]').press('Enter');
	},
	'Shift+Tab in the cell beside it': (page) => page.keyboard.press('Shift+Tab')
};

const openLamp = async (page: Page, address: string) => {
	const { promise, resolve: release } = Promise.withResolvers<void>();
	await page.route('**/assets/late-inputs*.js', async (route) => {
		await promise;
		await route.continue();
	});
	await open(page, address, 'products');
	const lamp = rows(page).filter({ hasText: 'Desk lamp' });
	await lamp.locator('[data-cell="stock"]').press('Enter');
	await expect(lamp.getByRole('spinbutton')).toBeFocused();
	return { lamp, release };
};

for (const [way, goesIn] of Object.entries(WAYS_IN)) {
	test(`what a person types after ${way} waits for the code of the field`, async ({
		page,
		address
	}) => {
		const { lamp, release } = await openLamp(page, address);
		const below = lamp.locator('+ tr').locator('[data-cell="price"]');
		await goesIn(page, lamp);
		await page.keyboard.type('121');
		await page.keyboard.press('Enter');
		await page.keyboard.type('50');
		release();
		await expect(below.getByRole('textbox')).toHaveValue('50');
		await expect(below.getByRole('textbox')).toBeFocused();
		await expect(lamp.locator('[data-cell="price"]')).toHaveText('€121.00');
		await page.keyboard.press('Enter');
		await expect(below).toHaveText('€50.00');
		await page.keyboard.press('Escape');
	});

	test(`a price that a person types after ${way} stays whole when the code of the field arrives halfway`, async ({
		page,
		address
	}) => {
		const { lamp, release } = await openLamp(page, address);
		const price = lamp.locator('[data-cell="price"]');
		await goesIn(page, lamp);
		await page.keyboard.type('12');
		release();
		await expect(price.getByRole('textbox')).toBeEditable();
		await page.keyboard.type('1');
		await expect(price.getByRole('textbox')).toHaveValue('121');
		await page.keyboard.press('Enter');
		await expect(price).toHaveText('€121.00');
		await page.keyboard.press('Escape');
	});
}

test('the address follows the shop below /demo', async ({ page, address }) => {
	await open(page, address, 'products');
	await rows(page).getByRole('link', { name: 'Desk lamp' }).click();
	const lamp = `${address}products/desk-lamp`;
	await expect(heading(page, 'Desk lamp')).toBeVisible();
	await expect(page).toHaveURL(lamp);
	await page.goBack();
	await expect(heading(page, 'Products')).toBeVisible();
	await expect(page).toHaveURL(`${address}products`);
	await openFeature(page, 'A list for one task');
	await expect(heading(page, 'To ship')).toBeVisible();
	await page.goBack();
	await expect(heading(page, 'Products')).toBeVisible();
	await page.goForward();
	await expect(heading(page, 'To ship')).toBeVisible();
	await page.reload();
	await expect(heading(page, 'To ship')).toBeVisible();
	await expect(page).toHaveURL(`${address}to-ship`);
});

test('the bar takes the theme of the shop at once and keeps it', async ({ page, address }) => {
	const shades = () =>
		bar(page).evaluate((element) => {
			const { backgroundColor, color } = getComputedStyle(element);
			return [backgroundColor, color];
		});
	await page.emulateMedia({ colorScheme: 'dark' });
	await open(page, address);
	await expect(heading(page, 'Sales')).toBeVisible();
	const dark = await shades();
	await page.emulateMedia({ colorScheme: 'light' });
	await expect.poll(shades).not.toEqual(dark);
	await page.locator('#sidebar').getByRole('button', { name: 'Ada' }).click();
	await page.getByRole('menuitemradio', { name: 'Dark' }).click();
	await expect.poll(shades).toEqual(dark);
	await expect(shop(page).getByText('€48,253.50').first()).toBeVisible();
	await page.route('**/assets/*.js', (route) => route.abort());
	await page.reload();
	await expect(page.getByText('This page did not arrive.')).toBeVisible();
	expect(await shades()).toEqual(dark);
});

test('the bar and an outline stand before the shop, and its files are few', async ({
	page,
	address
}) => {
	const arrives = Promise.withResolvers<void>();
	const files: string[] = [];
	await page.route('**/assets/*.js', async (route) => {
		files.push(route.request().url());
		await arrives.promise;
		await route.continue();
	});
	await page.goto(address, { waitUntil: 'commit' });
	const outline = page.getByText('The shop starts in your browser.');
	await expect(outline).toBeVisible();
	await openInBar(page, 'Features');
	await page.keyboard.press('Escape');
	arrives.resolve();
	await expect(heading(page, 'Sales')).toBeVisible();
	await expect(shop(page).getByText('€48,253.50').first()).toBeVisible();
	await expect(outline).toBeHidden();
	expect(new Set(files).size).toBeLessThan(20);
});

test('"Start over" brings back the shop, Ada and the theme of the device', async ({
	page,
	address
}) => {
	await open(page, address);
	await openFeature(page, 'The rights of a second person');
	await isGrace(page);
	await page.evaluate(() => localStorage.setItem('admin/theme', 'dark'));
	const visit = await openInBar(page, 'Only you see this');
	await expect(visit).toContainText('what you type stays there');
	await visit.getByRole('button', { name: 'Start over' }).click();
	await expect(page).toHaveURL(`${address}sales`);
	await expect(heading(page, 'Sales')).toBeVisible();
	await expect(page.locator('#sidebar')).toContainText('Ada');
	await expect(inMenu(page, 'Coupons')).toBeVisible();
	expect(await page.evaluate(() => localStorage.getItem('admin/theme'))).toBeNull();
});

test('a visitor whose browser blocks storage uses the shop, and a reload forgets their choices', async ({
	page,
	address
}) => {
	await page.addInitScript(() =>
		Object.defineProperty(window, 'localStorage', {
			get: () => {
				throw new DOMException('Access is denied for this document.', 'SecurityError');
			}
		})
	);
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page, address);
	await expect(heading(page, 'Sales')).toBeVisible();
	await openFeature(page, 'The rights of a second person');
	await isGrace(page);
	await page.locator('#sidebar').getByRole('button', { name: 'Grace' }).click();
	await page.getByRole('menuitemradio', { name: 'Dark' }).click();
	await expect(page.locator('html')).toHaveClass(/dark/);
	await page.reload();
	await expect(page.locator('#sidebar')).toContainText('Ada');
	await expect(heading(page, 'Products')).toBeVisible();
	await expect(page.locator('html')).not.toHaveClass(/dark/);
});

test('a visitor who signs out finds the way back, and Grace too', async ({ page, address }) => {
	await open(page, address);
	await openFeature(page, 'The rights of a second person');
	await isGrace(page);
	await signOut(page);
	const signIn = page.getByRole('alertdialog', { name: 'Sign in' });
	await expect(signIn).toContainText('Ada and Grace are made up.');
	await expect(signIn).toContainText('For Grace, type grace@example.com and hopper.');
	await expect(signIn.getByLabel('Email')).toHaveValue('ada@example.com');
	await signIn.getByRole('button', { name: 'Sign in' }).click();
	await expect(page.locator('#sidebar')).toContainText('Ada');
	await expect(inMenu(page, 'Coupons')).toBeVisible();
	await openFeature(page, 'The rights of a second person');
	await isGrace(page);
});

test('"Code" and "Only in the docs" name files of the repository', async ({ page, address }) => {
	const lines = (path: string) =>
		readFileSync(join(ROOT, path), 'utf8').trimEnd().split('\n').length;
	await open(page, address);
	for (const [title, names] of [
		['Sales', ['sales.ts', 'orders.ts']],
		['Customers', ['customer.ts', 'customers.ts']],
		['Desk lamp', ['product.ts', 'products.ts']]
	] as const) {
		if (title === 'Customers') await inMenu(page, title).click();
		if (title === 'Desk lamp') {
			await inMenu(page, 'Products').click();
			await rows(page).getByRole('link', { name: title }).click();
		}
		await expect(heading(page, title)).toBeVisible();
		const code = await openInBar(page, 'Code');
		const files = code.getByRole('link');
		await expect(files).toHaveCount(names.length + 1);
		for (const [index, name] of names.entries()) {
			const file = files.nth(index);
			await expect(file).toContainText(name);
			const [, path = ''] = (await file.getAttribute('href'))?.split('/blob/main/') ?? [];
			await expect(file).toContainText(`${lines(path)} lines`);
			await expect(file).toHaveAttribute('target', '_blank');
		}
		await expect(files.last()).toContainText('examples/sales');
		await page.keyboard.press('Escape');
	}
	const features = await openInBar(page, 'Features');
	const docs = features.locator('a[target="_blank"]');
	await expect(docs).toHaveCount(5);
	for (const link of await docs.all()) {
		const [, path = ''] = (await link.getAttribute('href'))?.split('/blob/main/') ?? [];
		expect(existsSync(join(ROOT, path)), path).toBe(true);
	}
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

	test('an entry scrolls to its part of the record, also from another record', async ({
		page,
		address
	}) => {
		await open(page, address, 'products/brass-pen');
		await expect(heading(page, 'Brass pen')).toBeVisible();
		await openFeature(page, 'The history of a record');
		await does['The history of a record']?.(page);
	});

	test('the bar fits, and its last entry opens', async ({ page, address }) => {
		await open(page, address, 'orders');
		await expect(heading(page, 'Orders')).toBeVisible();
		const width = () => page.evaluate(() => document.documentElement.scrollWidth);
		for (const wide of [360, 361, 365, 320]) {
			await page.setViewportSize({ width: wide, height: 640 });
			expect(await width()).toBe(wide);
		}
		for (const name of ['Features', 'Only you see this', 'Code']) {
			const button = bar(page).getByRole('button', { name, exact: true });
			await expect(button).toBeInViewport({ ratio: 1 });
			const popup = await openInBar(page, name);
			const box = await popup.boundingBox();
			expect(box && box.x >= 0 && box.x + box.width <= 320).toBe(true);
			await page.keyboard.press('Escape');
		}
		await openFeature(page, 'The rights of a second person');
		await expect(heading(page, 'Products')).toBeVisible();
		await expect(shop(page).getByText('Desk lamp').first()).toBeVisible();
	});
});

import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { holdBack, holdTasks, open, openBoard, signOut, test, visit } from './demo.ts';
import { catchPickers } from './picker.ts';

test.beforeEach(({ page, browserName }) => catchPickers(page, browserName));

const HEADS = ['Name', 'SKU', 'Price', 'Supplier'];
type Cells = readonly string[];
const written = (rows: readonly Cells[], sign = ',') =>
	rows
		.map((cells) => cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(sign))
		.join('\r\n');
const cellsIn = (text: string, sign = ',') =>
	text
		.replace('\uFEFF', '')
		.trimEnd()
		.split('\r\n')
		.map((line) => line.slice(1, -1).split(`"${sign}"`));
const mug = (at: number, ...others: Cells): Cells => [
	`Mug ${at}`,
	`M-${String(at).padStart(3, '0')}`,
	`${at}.5`,
	'Hollow Oak Goods',
	...others
];
const mugs = (count: number, from = 1) => Array.from({ length: count }, (_, at) => mug(from + at));

const button = (page: Page, name: string | RegExp) =>
	page.getByRole('button', { name, exact: true });
const field = (page: Page, head: string) =>
	page.getByRole('combobox', { name: `Field for ${head}`, exact: true });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Your actions' });
const heading = (page: Page, text: string) =>
	page.getByRole('heading', { name: text, exact: true });
const foot = (page: Page) => page.locator('#import-foot');
const reasons = (page: Page) => page.getByRole('rowgroup');
const products = (page: Page) => page.evaluate(() => window.shop.products());
const listed = (page: Page) => page.locator('tbody').getByRole('row');

const openImport = async (page: Page, path = '/products/import') => {
	await openBoard(page, path, 'e2e/shop.html');
	await expect(button(page, 'Choose file')).toBeVisible();
};
const give = async (
	page: Page,
	text: string | Buffer,
	name = 'products-2027.csv',
	{ keysAlone = false } = {}
) => {
	const choose = button(page, /^(Choose|Other) file$/);
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		keysAlone ? choose.press('Enter') : choose.click()
	]);
	await chooser.setFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
};
const fileAfter = async (page: Page, act: () => Promise<unknown>) => {
	const [download] = await Promise.all([page.waitForEvent('download'), act()]);
	return {
		name: download.suggestedFilename(),
		text: await readFile(await download.path(), 'utf8')
	};
};
const pick = async (page: Page, head: string, choice: string) => {
	await field(page, head).click();
	await page.getByRole('option', { name: choice, exact: true }).click();
	await expect(page.getByRole('option')).toHaveCount(0);
};
const check = (page: Page) => button(page, /^Check [\d,]+ rows?$/).click();
const bring = (page: Page) => button(page, /^Import [\d,]+ rows?$/).click();
const closePanel = (page: Page) =>
	panel(page).getByRole('button', { name: 'Close', exact: true }).click();
const again = async (page: Page) => {
	if (await panel(page).isVisible()) await closePanel(page);
	await page.getByRole('link', { name: 'Products', exact: true }).first().click();
	await page.getByRole('link', { name: 'Import products' }).click();
	await expect(button(page, 'Choose file')).toBeVisible();
};
const imported = async (page: Page, text: string, count: number) => {
	await give(page, text);
	await check(page);
	await bring(page);
	await expect(panel(page)).toContainText(`${count} done`);
};

test('a file goes from the list through its columns and its check into the list', async ({
	page
}) => {
	await openBoard(page, '/products', 'e2e/shop.html');
	const link = page.getByRole('link', { name: 'Import products' });
	await expect(link).toHaveAttribute('title', 'Add or change products from a file');
	await link.click();
	await expect(page.getByText('Nothing will be written before you press Import.')).toBeVisible();
	await expect(page.getByText('The ID or the SKU will find each one.')).toBeVisible();

	const rows = [HEADS, ...mugs(30)];
	await give(page, written(rows));
	await expect(field(page, 'Supplier')).toHaveText('Supplier');
	await expect(page.getByText('Five rows of the file as an example.')).toBeVisible();
	await check(page);
	await expect(page.getByText('All 30 rows are good', { exact: true })).toBeVisible();
	await expect(foot(page)).toHaveText(
		'30 products are new, 0 will change, and 0 will stay as they are.'
	);
	expect(await products(page)).toEqual([]);

	await bring(page);
	await expect(page).toHaveURL(/\/products$/);
	await expect(panel(page)).toContainText('Import 30 products');
	await expect(panel(page)).toContainText('30 done. From products-2027.csv.');
	await expect(listed(page)).toHaveCount(25);
	expect(await products(page)).toHaveLength(30);
});

test('the page keeps the tab until each part has gone, and asks nothing afterwards', async ({
	page,
	browserName
}) => {
	test.skip(browserName === 'webkit', 'Playwright closes a tab of WebKit without its question.');
	await openImport(page);
	await page.evaluate(() => window.shop.close('give'));
	await give(page, written([HEADS, ...mugs(3)]));
	await check(page);
	await bring(page);
	await expect(panel(page)).toContainText(
		'Keep this page open until products-2027.csv has arrived.'
	);
	const asked = page.waitForEvent('dialog');
	await page.close({ runBeforeUnload: true });
	const question = await asked;
	expect(question.type()).toBe('beforeunload');
	await question.dismiss();
	await page.evaluate(() => window.shop.open('give'));
	await expect(panel(page)).toContainText('3 done.');
	const closed = page.waitForEvent('close');
	await page.close({ runBeforeUnload: true });
	await closed;
});

const FAULTY = [
	mug(1),
	mug(2).with(3, 'ACME'),
	mug(3).with(2, 'on request'),
	mug(4).with(3, 'North Mill'),
	mug(5).with(0, ''),
	mug(6).with(1, 'M-001'),
	mug(7).with(3, 'ACME'),
	[...mug(8), 'S', 'too', 'much'],
	mug(9)
].map((cells) => (cells.length > 4 ? cells : [...cells, 'S']));

test('the file of the wrong rows is the same before the start and afterwards, and goes in once corrected', async ({
	page
}) => {
	await openImport(page);
	const heads = ['Name', 'SKU', 'Price', 'Vendor', 'Reason'];
	await give(page, written([heads, ...FAULTY]));
	await expect(foot(page)).toContainText(
		'1 thing is open. Vendor has no field and Supplier has no column.'
	);
	await pick(page, 'Vendor', 'Supplier');
	await check(page);
	await expect(page.getByText('2 rows are good, 7 are not', { exact: true })).toBeVisible();
	const titles = [
		'No supplier is called ACME.',
		'Two suppliers are called North Mill. Write the ID.'
	];
	for (const title of titles) await expect(reasons(page).filter({ hasText: title })).toBeVisible();
	await expect(reasons(page).first()).toContainText('2 rows');

	const before = await fileAfter(page, () => button(page, 'Save the 7 wrong rows').click());
	expect(before.name).toBe('products-2027-wrong.csv');
	const [head, ...rows] = cellsIn(before.text);
	expect(head).toEqual([...heads, '', '', 'Why this row stayed out']);
	expect(rows.map((cells) => cells.at(-1))).toEqual([
		'Supplier: No supplier is called ACME.',
		'Price: Enter an amount in EUR, such as 1234.5.',
		'Supplier: Two suppliers are called North Mill. Write the ID.',
		'Name: Enter a name.',
		'The SKU stands in line 2 too.',
		'Supplier: No supplier is called ACME.',
		'It has 7 cells, and the file has 5 columns.'
	]);
	const wrong = FAULTY.filter((_, at) => ![0, 8].includes(at));
	expect(rows.map((cells) => cells.slice(0, 7))).toEqual(
		wrong.map((cells) => Array.from({ length: 7 }, (_, at) => cells[at] ?? ''))
	);

	await bring(page);
	await expect(panel(page)).toContainText('2 done, 7 left out.');
	await expect(panel(page)).toContainText('No supplier is called ACME.');
	const after = await fileAfter(page, () => button(page, 'Save the 7 wrong rows').click());
	expect(after).toEqual(before);

	await again(page);
	const corrected = [
		head ?? [],
		...rows.map((cells, at) =>
			cells
				.with(0, cells[0] || 'Named')
				.with(1, `N-${at}`)
				.with(2, '3')
				.with(3, 'Reed and Rush')
				.with(5, '')
				.with(6, '')
		)
	];
	await give(page, written(corrected), 'corrected.csv');
	await pick(page, 'Vendor', 'Supplier');
	await expect(page.getByText('An earlier import wrote these reasons.')).toBeVisible();
	await check(page);
	await bring(page);
	await expect(panel(page)).toContainText('7 done. From corrected.csv.');
	const stored = await products(page);
	expect(stored).toHaveLength(9);
	expect(stored.map(({ reason }) => reason)).toEqual(Array.from({ length: 9 }, () => 'S'));
});

test('a person corrects cells, one supplier for many rows and one row alone, and saves what they corrected', async ({
	page
}) => {
	await openImport(page);
	const rows = [
		...mugs(3),
		...mugs(12, 10).map((cells) => cells.with(3, 'ACME')),
		mug(40).with(2, '@ada')
	];
	await give(page, written([HEADS, ...rows]));
	await check(page);
	const acme = reasons(page).filter({ hasText: 'No supplier is called ACME.' });
	await expect(acme).toContainText('12 rows');

	await page.getByRole('searchbox', { name: 'Find a wrong row' }).fill('m-013');
	await expect(page.getByRole('cell', { name: 'Mug 13', exact: true })).toBeVisible();
	await expect(page.getByRole('cell', { name: 'Mug 12', exact: true })).toHaveCount(0);
	await page.getByRole('searchbox', { name: 'Find a wrong row' }).fill('');

	await acme.getByRole('combobox', { name: 'Supplier for all 12 rows with ACME' }).click();
	await page.getByRole('option', { name: 'Reed and Rush' }).click();
	await expect(page.getByText('ACME is Reed and Rush in 12 rows')).toBeVisible();
	await expect(page.getByText('15 rows are good, 1 is not', { exact: true })).toBeVisible();

	const price = page.getByRole('textbox', { name: 'Price, line 17' });
	await price.fill('five');
	await price.press('Enter');
	await expect(price).toHaveAttribute('aria-invalid', 'true');
	await price.fill('5');
	await price.press('Enter');
	await expect(page.getByText('Good now', { exact: true })).toBeAttached();
	await expect(page.getByText('All 16 rows are good', { exact: true })).toBeVisible();
	const saved = await fileAfter(page, () => button(page, 'Save the 13 corrected rows').click());
	expect(saved.name).toBe('products-2027-corrected.csv');
	const [, ...cells] = cellsIn(saved.text);
	expect(cells.map((each) => each[3])).toEqual([
		...Array.from({ length: 12 }, () => 'Reed and Rush'),
		'Hollow Oak Goods'
	]);
	expect(cells.at(-1)?.[2]).toBe('5');

	await bring(page);
	await expect(panel(page)).toContainText('16 done.');
	const stored = await products(page);
	expect(stored.filter(({ supplierId }) => supplierId === 'reed')).toHaveLength(12);
	expect(stored.find(({ sku }) => sku === 'M-040')?.price).toBe(5);
});

test('a row with a handle stays out for its price and goes in with its handle', async ({
	page
}) => {
	await openImport(page);
	const heads = [...HEADS, 'Contact'];
	await give(page, written([heads, mug(1, '@ada').with(2, 'x')]));
	await check(page);
	const { text } = await fileAfter(page, () => button(page, 'Save the wrong row').click());
	const [head = [], [...row] = []] = cellsIn(text);
	expect(row[4]).toBe("'@ada");
	await give(page, written([head, row.with(2, '7')]), 'corrected.csv');
	await check(page);
	await bring(page);
	await expect(panel(page)).toContainText('1 done.');
	expect(await products(page)).toMatchObject([{ contact: '@ada', price: 7 }]);
});

test('a column that can be read in two ways and an empty field keep the check closed', async ({
	page
}) => {
	await openImport(page);
	const heads = ['Name', 'SKU', 'Supplier', 'Added on'];
	const rowsOf = (day: string) =>
		written([
			heads,
			...mugs(3).map(([name = '', sku = '', , supplier = '']) => [name, sku, supplier, day])
		]);
	await give(page, rowsOf('01/02/2026'));
	await expect(foot(page)).toContainText('2 things are open.');
	await expect(page.getByText('Price has no column.', { exact: true })).toBeVisible();
	await expect(button(page, 'Check 3 rows')).toHaveAttribute('aria-disabled', 'true');
	const ways = page.getByRole('radiogroup', { name: 'How to read Added on' });
	await expect(ways.getByRole('radio')).toHaveCount(2);
	await expect(ways).toContainText('Feb 1, 2026, day first');
	await expect(ways).toContainText('Jan 2, 2026, month first');

	await give(
		page,
		written([[...HEADS, 'Added on'], ...mugs(3).map((cells) => [...cells, '01/02/2026'])])
	);
	await page.getByRole('radio', { name: /month first/ }).click();
	await check(page);
	await expect(page.getByText('01/02/2026 is Jan 2, 2026.')).toBeVisible();
	await bring(page);
	await expect(panel(page)).toContainText('3 done.');
	const days = (await products(page)).map(({ addedOn }) => addedOn);
	expect(days).toEqual(['2026-01-02', '2026-01-02', '2026-01-02']);
});

test('the same file finds its rows again, and brings them in as new once the first ones are archived', async ({
	page
}) => {
	await openImport(page);
	const file = written([HEADS, ...mugs(6)]);
	await imported(page, file, 6);
	await again(page);
	await give(page, file);
	await check(page);
	await expect(page.getByText('6 rows of this file went in before', { exact: true })).toBeVisible();
	await expect(foot(page)).toHaveText(
		'0 products are new, 0 will change, and 6 will stay as they are.'
	);
	await expect(button(page, 'Import 0 rows')).toHaveAttribute('aria-disabled', 'true');
	await expect(page.getByRole('radio', { name: /as new/ })).toHaveCount(0);

	await button(page, /^Your actions/).click();
	await expect(panel(page)).toContainText('Will archive the 6 new products.');
	await button(page, 'Take the import back').click();
	const question = page.getByRole('dialog', { name: 'Archive 6 products' });
	await expect(question).toContainText('6 new products');
	await expect(question).toContainText('Also those that somebody changed since the import.');
	expect(await products(page)).toHaveLength(6);
	await question.getByRole('button', { name: 'Archive 6 products' }).click();
	await expect.poll(() => products(page)).toHaveLength(0);

	await again(page);
	await give(page, file);
	await check(page);
	await page.getByRole('radio', { name: /as new/ }).click();
	await expect(foot(page)).toHaveText(
		'6 products are new, 0 will change, and 0 will stay as they are.'
	);
	await bring(page);
	await expect.poll(() => products(page)).toHaveLength(6);
});

test.describe('a browser in Berlin', () => {
	test.use({ locale: 'de-DE', timezoneId: 'Europe/Berlin' });

	test('an exported file with one new price changes this price alone', async ({ page }) => {
		await openBoard(page, '/products', 'e2e/shop.html');
		await expect(button(page, 'Export 0 products')).toBeVisible();
		const twice = Date.UTC(2026, 9, 25, 1, 30, 12, 345);
		await page.evaluate(
			async ({ twice }) => {
				const about = { size: '3/4', addedOn: '2026-01-02', contact: '@ada', reason: '=1+1' };
				const add = (id: string, supplierId: string, rest: object = {}) => ({
					id,
					name: `Mug ${id}`,
					sku: `00${id}`,
					price: 1234.5,
					supplierId,
					state: 'ordered' as const,
					...about,
					...rest
				});
				await window.shop.add([
					add('1', 'oak', { soldAt: twice }),
					add('2', 'north-2', { soldAt: twice - 3_600_000 }),
					add('3', 'reed', { soldAt: null })
				]);
				await window.shop.archiveSupplier('reed');
			},
			{ twice }
		);
		await page.getByRole('link', { name: 'Suppliers' }).click();
		await expect(heading(page, 'Suppliers')).toBeVisible();
		await page.getByRole('link', { name: 'Products', exact: true }).first().click();
		await expect(listed(page)).toHaveCount(3);
		const { text } = await fileAfter(page, () => button(page, 'Export 3 products').click());
		const before = await products(page);
		await again(page);
		const rows = cellsIn(text, ';');
		const price = rows[0]?.indexOf('Price') ?? -1;
		const changed = rows.map((cells) =>
			cells.includes('Mug 1') ? cells.with(price, '99,5') : cells
		);
		await give(page, `\uFEFF${written(changed, ';')}`);
		await check(page);
		await expect(page.getByText('3 rows are products that exist', { exact: true })).toBeVisible();
		await page.getByRole('radio', { name: /Change them/ }).click();
		const ticks = page.getByRole('list', { name: 'Fields that will change' }).getByRole('listitem');
		await expect(ticks).toHaveCount(1);
		await expect(ticks).toContainText('Pricewill change in 1 row');
		await expect(foot(page)).toHaveText(
			'0 products are new, 1 will change, and 2 will stay as they are.'
		);
		await bring(page);
		await expect(panel(page)).toContainText('1 done.');
		await expect(panel(page).getByText('Take the import back')).toHaveCount(0);
		expect(await products(page)).toEqual(
			before.map((product) => (product.name === 'Mug 1' ? { ...product, price: 99.5 } : product))
		);
	});
});

test('a tick taken away leaves the fields alone that a spreadsheet rewrote', async ({ page }) => {
	await openImport(page);
	const heads = [...HEADS, 'Size', 'Added on'];
	const rows = mugs(4).map((cells, at) => [...cells.with(1, `0012${at}`), '3/4', '2026-01-02']);
	await imported(page, written([heads, ...rows]), 4);
	const before = await products(page);
	await closePanel(page);
	const { text } = await fileAfter(page, () => button(page, 'Export 4 products').click());
	const [head = [], ...exported] = cellsIn(text);
	const at = (title: string) => head.indexOf(title);
	const rewritten = exported.map((cells, row) =>
		cells
			.with(at('SKU'), String(Number(cells[at('SKU')])))
			.with(at('Size'), '03/04/26')
			.with(at('Added on'), 'Friday')
			.with(at('Price'), row < 2 ? '80' : (cells[at('Price')] ?? ''))
	);
	await again(page);
	await give(page, written([head, ...rewritten]));
	await check(page);
	await page.getByRole('radio', { name: /Change them/ }).click();
	const ticks = page.getByRole('list', { name: 'Fields that will change' }).getByRole('listitem');
	await expect(ticks).toHaveText([
		/Added on\s*will change in 4 rows\s*Jan 2, 2026 will become\s+→ Friday/
	]);
	const untick = (title: string) =>
		ticks.getByRole('checkbox', { name: title, exact: true }).click();
	await untick('Added on');
	await expect(ticks).toHaveCount(4);
	await untick('SKU');
	await untick('Size');
	await expect(foot(page)).toHaveText(
		'0 products are new, 2 will change, and 2 will stay as they are.'
	);
	await bring(page);
	await expect(panel(page)).toContainText('2 done.');
	const after = await products(page);
	const omitted = (all: typeof after) => all.map((product) => ({ ...product, price: null }));
	expect(omitted(after)).toEqual(omitted(before));
	expect(after.filter(({ price }) => price === 80)).toHaveLength(2);
});

test('a file that is no import is refused with a sentence before the server hears of it', async ({
	page
}) => {
	await openImport(page);
	await page.evaluate(() => window.shop.cut());
	const refused = async (name: string, text: string | Buffer, sentence: string) => {
		await give(page, text, name);
		await expect(page.getByRole('alert')).toContainText(sentence);
		await expect(button(page, 'Choose file')).toBeVisible();
	};
	await refused('empty.csv', '', 'It is empty.');
	await refused('long.csv', `Name\n${'a\n'.repeat(50_001)}`, 'It has more than 50,000 rows.');
	await refused('large.csv', Buffer.alloc(21_000_000, 'a'), '20 MB');
	await refused('sheet.csv', Buffer.from('504b0304140000', 'hex'), 'CSV');
});

test('a person without the right sees no button, and the address is an unknown one', async ({
	page
}) => {
	await openBoard(page, '/products', 'e2e/shop.html', '10');
	await expect(heading(page, 'Products')).toBeVisible();
	await expect(button(page, 'Columns')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Import products' })).toHaveCount(0);
	const unknown = async (path: string) => {
		await visit(page, path);
		await expect(page.getByText('This page does not exist.')).toBeVisible();
		return page.getByRole('main').innerText();
	};
	expect(await unknown('/products/import')).toBe(await unknown('/nowhere'));
	await visit(page, '/suppliers');
	await expect(page.getByRole('link', { name: 'Import suppliers' })).toBeVisible();
});

test('a check without an answer goes on after a press, and a start pressed twice makes one import', async ({
	page
}) => {
	await openImport(page);
	await give(page, written([HEADS, ...mugs(3)]));
	await page.evaluate(() => window.shop.close('check'));
	await check(page);
	await expect(page.getByText('0 of 3 rows')).toBeVisible();
	await button(page, 'Cancel').click();
	await expect(field(page, 'Name')).toBeVisible();
	await page.evaluate(() => window.shop.open('check'));
	await check(page);
	await expect(page.getByText('All 3 rows are good', { exact: true })).toBeVisible();
	await page.evaluate(() => window.shop.close('start'));
	await bring(page);
	await expect(button(page, 'Starting')).toHaveAttribute('aria-disabled', 'true');
	await page.evaluate(() => window.shop.open('start'));
	await expect(panel(page)).toContainText('3 done.');
	expect(await products(page)).toHaveLength(3);
});

test('a person who may no longer import is told so, and nothing is written', async ({ page }) => {
	await openImport(page);
	await give(page, written([HEADS, ...mugs(3)]));
	await page.evaluate(() => window.shop.rank('reception'));
	await check(page);
	await expect(page.getByRole('alert')).toContainText('You may no longer import.');
	expect(await products(page)).toEqual([]);
});

test('corrections are asked for before the page lets them go', async ({ page }) => {
	await openImport(page);
	await give(page, written([HEADS, mug(1).with(2, 'x'), mug(2)]));
	await check(page);
	await page.getByRole('textbox', { name: 'Price, line 2' }).fill('4');
	await page.getByRole('textbox', { name: 'Price, line 2' }).press('Enter');
	await expect(page.getByText('All 2 rows are good', { exact: true })).toBeVisible();
	await page.getByRole('link', { name: 'Suppliers' }).click();
	const question = page.getByRole('alertdialog', { name: 'Discard your corrections?' });
	await question.getByRole('button', { name: 'Keep correcting' }).click();
	await expect(page).toHaveURL(/\/products\/import$/);
	await page.getByRole('link', { name: 'Suppliers' }).click();
	await question.getByRole('button', { name: 'Discard' }).click();
	await expect(page).toHaveURL(/\/suppliers$/);
});

test('another file asks before it takes the place of corrected rows', async ({ page }) => {
	await openImport(page);
	await give(page, written([HEADS, mug(1).with(2, 'x'), mug(2)]));
	await check(page);
	await page.getByRole('textbox', { name: 'Price, line 2' }).fill('4');
	await page.getByRole('textbox', { name: 'Price, line 2' }).press('Enter');
	await expect(page.getByText('All 2 rows are good', { exact: true })).toBeVisible();
	const other = written([HEADS, ...mugs(5)]);
	await give(page, other, 'other.csv');
	const question = page.getByRole('alertdialog', { name: 'Discard your corrections?' });
	await question.getByRole('button', { name: 'Keep correcting' }).click();
	await expect(page.getByText('All 2 rows are good', { exact: true })).toBeVisible();
	await give(page, other, 'other.csv');
	await question.getByRole('button', { name: 'Discard' }).click();
	await expect(page.getByText('other.csv', { exact: true })).toBeVisible();
	await expect(button(page, 'Check 5 rows')).toBeVisible();
});

test('a product that its SKU finds stays as it is when one cell of its row cannot be read', async ({
	page
}) => {
	await openImport(page);
	await imported(page, written([HEADS, mug(1)]), 1);
	await again(page);
	await give(page, written([[...HEADS, 'Added on'], mug(1, 'Friday').with(2, '7')]));
	await check(page);
	await expect(page.getByText('1 row is a product that exists', { exact: true })).toBeVisible();
	await expect(foot(page)).toHaveText(
		'0 products are new, 0 will change, and 1 will stay as it is.'
	);
	await page.getByRole('radio', { name: /Change it/ }).click();
	await expect(reasons(page)).toContainText('Enter a day, such as 2027-01-31.');
	await expect(reasons(page)).not.toContainText('SKU');
	await page.getByRole('checkbox', { name: 'Added on', exact: true }).click();
	await expect(foot(page)).toHaveText(
		'0 products are new, 1 will change, and 0 will stay as they are.'
	);
	await bring(page);
	await expect.poll(async () => (await products(page))[0]?.price).toBe(7);
	expect(await products(page)).toHaveLength(1);
});

test('a field that has to be filled and is hidden from the person closes the check with its reason', async ({
	page
}) => {
	await openImport(page, '/pots/import');
	await expect(page.getByText('Name has to be filled.')).toBeVisible();
	await give(page, 'Name\nBlue pot', 'pots.csv');
	await expect(foot(page)).toHaveText('1 thing is open. Margin has no column.');
	await expect(
		page.getByText('Every pot needs one, and you may not see or change it. Ask somebody who may.')
	).toBeVisible();
	await expect(button(page, 'Check 1 row')).toHaveAttribute('aria-disabled', 'true');
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('the columns that need the person stand first, and keys alone bring the file in', async ({
		page
	}) => {
		await openImport(page);
		const rows = mugs(3).map((cells) => [...cells, 'S1']);
		await give(page, written([['Name', 'SKU', 'Price', 'Vendor', 'Shelf'], ...rows]));
		const columns = page.getByRole('list', { name: 'Columns of the file' }).getByRole('listitem');
		await expect(columns.first()).toContainText('Vendor');
		await expect(columns.nth(1)).toContainText('Shelf');
		const wide = () =>
			page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
		expect(await wide()).toBe(0);
		const choose = async (head: string, letters: string) => {
			await field(page, head).focus();
			await page.keyboard.press('Enter');
			await expect(page.getByRole('option').first()).toBeVisible();
			await page.keyboard.type(letters);
			await page.keyboard.press('Enter');
		};
		await choose('Vendor', 'Supp');
		await choose('Shelf', 'Leave');
		await button(page, 'Check 3 rows').focus();
		await page.keyboard.press('Enter');
		await expect(page.getByText('All 3 rows are good', { exact: true })).toBeVisible();
		await expect(heading(page, 'Import products')).toBeVisible();
		expect(await wide()).toBe(0);
		await button(page, 'Import 3 rows').focus();
		await page.keyboard.press('Enter');
		await expect(panel(page)).toContainText('3 done.');
	});
});

test('a list without Archive on many records offers no way back', async ({ page }) => {
	await openImport(page, '/labels/import');
	await give(page, 'Text\nFragile\nThis side up', 'labels.csv');
	await check(page);
	await bring(page);
	await expect(panel(page)).toContainText('2 done. From labels.csv.');
	await expect(button(page, 'Take the import back')).toHaveCount(0);
});

test('the example file goes in as it is', async ({ page }) => {
	await openImport(page);
	const { name, text } = await fileAfter(page, () =>
		button(page, 'Download products-example.csv').click()
	);
	expect(name).toBe('products-example.csv');
	const [heads = [], row = [], ...others] = cellsIn(text);
	expect(others).toEqual([]);
	await give(page, written([heads, row.with(heads.indexOf('Supplier'), 'Reed and Rush')]));
	await check(page);
	await expect(page.getByText('The row is good', { exact: true })).toBeVisible();
});

test('another device shows the import and gives back the same file', async ({
	page,
	few,
	context
}) => {
	await open(page, few, { path: '/parts/import' });
	const rows = [
		['Name', 'Internal'],
		['Rail', 'Yes'],
		['Brace', 'perhaps'],
		['Strut', 'No']
	];
	await give(page, written(rows), 'parts.csv');
	await check(page);
	await bring(page);
	await expect(panel(page)).toContainText('2 done, 1 left out.');
	await expect(panel(page)).toContainText('Internal: Enter Yes or No.');
	const here = await fileAfter(page, () => button(page, 'Save the wrong row').click());
	const other = await context.newPage();
	await open(other, few, { path: '/repairs' });
	await button(other, /^Your actions/).click();
	await expect(panel(other)).toContainText('2 done, 1 left out. From parts.csv.');
	const there = await fileAfter(other, () => button(other, 'Save the wrong row').click());
	expect(there).toEqual(here);
	expect(cellsIn(there.text)[1]?.slice(0, 2)).toEqual(['Brace', 'perhaps']);
});

test('a person who signs in after another one gets nothing of their file', async ({
	page,
	few
}) => {
	await open(page, few, { path: '/parts/import' });
	const checks = await holdBack(page, 'PilasterImportCheck');
	await give(
		page,
		written([
			['Name', 'Internal'],
			['Hidden rail', 'Yes']
		]),
		'own-parts.csv'
	);
	await check(page);
	await expect.poll(() => checks.held).toHaveLength(1);
	await signOut(page);
	const question = page.getByRole('alertdialog', { name: 'Sign in' });
	await question.getByRole('combobox', { name: 'Person' }).click();
	await page.getByRole('option', { name: 'Brisa Ashdown' }).click();
	await button(page, 'Sign in as Brisa Ashdown').click();
	await expect(question).toHaveCount(0);
	checks.release();
	await page.getByRole('link', { name: 'Parts', exact: true }).first().click();
	await page.getByRole('link', { name: 'Import parts' }).click();
	await expect(button(page, 'Choose file')).toBeVisible();
	await expect(page.getByText('own-parts.csv')).toHaveCount(0);
	expect(checks.held).toHaveLength(1);
});

test('a check ends also when a person turns the phone as its last answer comes', async ({
	page,
	few
}) => {
	const tasks = await holdTasks(page);
	await page.setViewportSize({ width: 844, height: 390 });
	await open(page, few, { path: '/parts/import' });
	const answer = await holdBack(page, 'PilasterImportCheck');
	await give(
		page,
		written([
			['Name', 'Internal'],
			['Rail', 'Yes']
		]),
		'parts.csv',
		{ keysAlone: true }
	);
	await button(page, 'Check 1 row').press('Enter');
	await expect.poll(() => answer.held.length).toBe(1);
	const rest = await page.evaluateHandle(() => {
		const later = window.setTimeout;
		const held: Array<() => void> = [];
		window.setTimeout = ((run: () => void, ms: number) =>
			ms > 1 ? later(run, ms) : held.push(run)) as typeof later;
		const phone = matchMedia('(width < 48rem)');
		const turned = new Promise((done) => phone.addEventListener('change', done, { once: true }));
		return { held, phone, turned: turned.then(() => {}), end: () => (window.setTimeout = later) };
	});
	answer.release();
	await expect.poll(() => rest.evaluate(({ held }) => held.length)).toBe(1);
	await tasks.fromNow();
	await rest.evaluate(({ held, end }) => {
		end();
		for (const run of held) run();
	});
	await page.setViewportSize({ width: 390, height: 844 });
	await rest.evaluate(({ turned }) => turned);
	await tasks.release();
	await expect(page.getByText('The row is good', { exact: true })).toBeVisible();
});

test('10,000 rows are checked with one match changed, and each reason has its number', async ({
	page,
	few
}) => {
	await open(page, few, { path: '/parts/import' });
	const rows = Array.from({ length: 10_000 }, (_, at) => [
		`Rail ${at}`,
		at < 388 ? (at < 300 ? 'on request' : 'gratis?') : '4.50',
		'Yes'
	]);
	await give(page, written([['Name', 'Cost', 'Internal'], ...rows]), 'parts.csv');
	await expect(page.getByText('Five rows of the file as an example.')).toBeVisible();
	await pick(page, 'Cost', 'Price');
	await check(page);
	await expect(page.getByText('9,612 rows are good, 388 are not', { exact: true })).toBeVisible();
	await expect(reasons(page)).toHaveCount(1);
	await expect(reasons(page)).toContainText('388 rows');
	await expect(foot(page)).toHaveText(
		'9,612 parts are new, 0 will change, and 0 will stay as they are. The 388 wrong rows will stay out, and their file will wait in Your actions for 7 days.'
	);
	await expect(button(page, 'Import 9,612 rows')).toBeEnabled();
});

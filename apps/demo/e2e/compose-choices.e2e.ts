import { devices, expect, type Locator, type Page } from '@playwright/test';
import { firstFocus, holdBack, open, set, test } from './demo.ts';

const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];

const [room] = set.rooms as [(typeof set.rooms)[number]];
const nook = (name: string, at: number) => ({ ...room, id: `9${at}`, name: `${name} Nook` });
const crowd = {
	...set,
	bookings: set.bookings.slice(0, 40),
	rooms: [
		...set.rooms,
		...Array.from({ length: 20 }, (_, at) => nook(`Ivory ${at + 1}`, at + 10)),
		nook('Zelda', 1),
		nook('Zoe', 2)
	]
};

const options = (page: Page) => page.getByRole('option');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const choice = (page: Page, name: string) =>
	page.locator('button').and(page.getByRole('combobox', { name }));

const twoFrames = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<void>((passed) =>
				requestAnimationFrame(() => requestAnimationFrame(() => passed()))
			)
	);

const compose = async (page: Page) => {
	const keys = await page.context().newCDPSession(page);
	let word = '';
	return {
		say: async (text: string) => {
			for (let at = word.length + 1; at <= text.length; at += 1)
				await keys.send('Input.imeSetComposition', {
					text: text.slice(0, at),
					selectionStart: at,
					selectionEnd: at
				});
			word = text;
		},
		keep: async () => {
			await keys.send('Input.insertText', { text: word });
			word = '';
		}
	};
};

const reference = (name: string) => async (page: Page) => {
	await firstFocus(page);
	await choice(page, name).tap();
	const search = page.getByRole('combobox', { name: `Search ${name.toLowerCase()}` });
	await search.tap();
	return search;
};
const gone = (input: Locator) => expect(input).toHaveCount(0);
const several = (name: string) => async (page: Page) => {
	await firstFocus(page);
	const input = page.getByRole('combobox', { name });
	await input.tap();
	return input;
};
const emptied = (input: Locator) => expect(input).toHaveValue('');
const filters = async (page: Page) => {
	await button(page, 'Filter').tap();
	const search = page.getByRole('combobox', { name: 'Find a filter' });
	await search.tap();
	return search;
};
const chip = (page: Page, name: string, text: string) =>
	page
		.getByRole('toolbar', { name })
		.locator('[data-slot=combobox-chip]')
		.filter({ hasText: text });

type Kind = {
	readonly path: string;
	readonly open: (page: Page) => Promise<Locator>;
	readonly letters: ReadonlyArray<readonly [text: string, shown: readonly string[]]>;
	readonly taken: (page: Page) => Locator;
	readonly after: (input: Locator) => Promise<void>;
	readonly afterEscape?: (input: Locator) => Promise<void>;
};

const lanterns = ['Lantern Lab', 'Lantern Lounge', 'Lantern Workshop'];

const kinds: Record<string, Kind> = {
	'a room': {
		path: '/bookings/new',
		open: reference('Room'),
		letters: [
			['lan', [...lanterns, 'New room “lan”']],
			['lantern', [...lanterns, 'New room “lantern”']]
		],
		taken: (page) => choice(page, 'Room').filter({ hasText: 'Lantern Lab' }),
		after: gone
	},
	'a room that the first answer lacks': {
		path: '/repairs/new',
		open: reference('Room'),
		letters: [
			['z', ['Zelda Nook', 'Zoe Nook', 'New room “z”']],
			['zel', ['Zelda Nook', 'New room “zel”']]
		],
		taken: (page) => choice(page, 'Room').filter({ hasText: 'Zelda Nook' }),
		after: gone
	},
	'the parts of a repair': {
		path: '/repairs/new',
		open: several('Parts'),
		letters: [
			['hi', ['Hinge', 'New part “hi”']],
			['hin', ['Hinge', 'New part “hin”']]
		],
		taken: (page) => chip(page, 'Parts', 'Hinge'),
		after: emptied
	},
	'a new tag': {
		path: '/repairs/new',
		open: several('Tags'),
		letters: [
			['dra', ['draNew tag']],
			['draught', ['draughtNew tag']]
		],
		taken: (page) => chip(page, 'Tags', 'draught'),
		after: emptied
	},
	'a country': {
		path: '/parts/new',
		open: reference('Made in'),
		letters: [
			['ger', ['Algeria', 'Germany', 'Niger', 'Nigeria']],
			['germ', ['Germany']]
		],
		taken: (page) => choice(page, 'Made in').filter({ hasText: 'Germany' }),
		after: gone
	},
	'a filter': {
		path: '/bookings',
		open: filters,
		letters: [
			['roo', ['Room']],
			['room', ['Room']]
		],
		taken: (page) => page.getByRole('dialog', { name: 'Room' }),
		after: gone
	},
	'the value of a filter': {
		path: '/bookings',
		open: async (page) => {
			await filters(page);
			await page.getByRole('option', { name: 'Room', exact: true }).tap();
			const search = page.getByRole('dialog', { name: 'Room' }).getByRole('combobox');
			await search.tap();
			return search;
		},
		letters: [
			['lan', lanterns],
			['lantern', lanterns]
		],
		taken: (page) =>
			page.getByRole('button', { name: 'Room: Lantern Lab', exact: true, includeHidden: true }),
		after: (input) => expect(input).toHaveValue('lantern'),
		afterEscape: gone
	},
	'the search over everything': {
		path: '/repairs',
		open: async (page) => {
			await button(page, 'Search everything').tap();
			const search = page.getByRole('combobox', { name: 'Search', exact: true });
			await expect(search).toBeFocused();
			return search;
		},
		letters: [
			['calen', ['Calendar Bookings', 'Calendar link Will open the list of rooms first']],
			['calendar', ['Calendar Bookings', 'Calendar link Will open the list of rooms first']]
		],
		taken: (page) => page.getByRole('heading', { level: 1, name: 'Mon, Dec 28' }),
		after: gone
	}
};

test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium composes over CDP');

const follows = async (page: Page, { open: opens, letters }: Kind) => {
	const input = await opens(page);
	const word = await compose(page);
	for (const [text, shown] of letters) {
		await word.say(text);
		await expect(options(page)).toHaveText([...shown]);
		await expect(input).toHaveValue(text);
	}
	return input;
};

test.describe('on Android', () => {
	test.use({ userAgent, viewport, deviceScaleFactor, isMobile, hasTouch });

	for (const [name, kind] of Object.entries(kinds)) {
		const { path, taken, after, afterEscape = after } = kind;
		for (const [way, take] of [
			['a tap', (page: Page) => options(page).first().tap()],
			['Enter', (page: Page) => page.keyboard.press('Enter')]
		] as const)
			test(`${name}: the list follows each letter of a word, and ${way} in it takes the first row`, async ({
				page,
				start
			}) => {
				await open(page, await start(crowd), { path });
				const input = await follows(page, kind);
				await take(page);
				await expect(taken(page)).toBeVisible();
				await twoFrames(page);
				await after(input);
			});

		test(`${name}: Escape in the middle of a word takes nothing`, async ({ page, start }) => {
			await open(page, await start(crowd), { path });
			const input = await follows(page, kind);
			await page.keyboard.press('Escape');
			await twoFrames(page);
			await afterEscape(input);
			await expect(taken(page)).toHaveCount(0);
		});
	}

	test('a tag that a person taps after the keyboard opened its word again leaves no letters behind', async ({
		page,
		start
	}) => {
		await open(page, await start(crowd), { path: '/repairs/new' });
		const input = await several('Tags')(page);
		await page.keyboard.type('draught');
		await expect(options(page)).toHaveText(['draughtNew tag']);
		await input.dispatchEvent('compositionstart');
		await options(page).first().tap();
		await expect(chip(page, 'Tags', 'draught')).toBeVisible();
		await emptied(input);
	});

	test('an answer in the middle of a word leaves its letters, and the next word goes on', async ({
		page,
		start
	}) => {
		await open(page, await start(crowd), { path: '/repairs/new' });
		const input = await reference('Room')(page);
		const asked = await holdBack(page, 'RepairChoices', '"search":"ze"');
		const word = await compose(page);
		await word.say('ze');
		await expect.poll(() => asked.held.length).toBe(1);
		await word.say('zel');
		asked.release();
		await expect(options(page)).toHaveText(['Zelda Nook', 'New room “zel”']);
		await word.say('zelda');
		await word.keep();
		await expect(input).toHaveValue('zelda');
		await page.keyboard.type(' ');
		await word.say('noo');
		await expect(input).toHaveValue('zelda noo');
		await expect(options(page)).toHaveText(['Zelda Nook', 'New room “zelda noo”']);
		await page.keyboard.press('Backspace');
		await expect(input).toHaveValue('zelda no');
	});
});

test('on another system the list waits for the end of a word', async ({ page, start }) => {
	await open(page, await start(crowd), { path: '/parts/new' });
	await firstFocus(page);
	await choice(page, 'Made in').click();
	const input = page.getByRole('combobox', { name: 'Search made in' });
	await expect(input).toBeFocused();
	const all = await options(page).count();
	const word = await compose(page);
	await word.say('germ');
	await expect(input).toHaveValue('germ');
	await twoFrames(page);
	await expect(options(page)).toHaveCount(all);
	await word.keep();
	await expect(options(page)).toHaveText(['Germany']);
	await expect(input).toHaveValue('germ');
});

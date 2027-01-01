import * as Schema from 'effect/Schema';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as Admin from './internal.ts';
import { checkDashboards } from './dashboard.ts';
import { readAddress, writeAddress } from './testing/address.ts';
import { Asking, Item, Items, Loans, MayEnter, reads } from './testing/loans.ts';

const usual = readAddress(Loans, '');

test('an empty address is the default list, and the default list has an empty address', () => {
	expect(usual).toEqual({ search: '', page: 1 });
	expect(writeAddress(Loans, usual)).toBe('');
	expect(Admin.listingOf(Loans, usual).sort).toEqual({ by: 'copies', descending: false });
});

test.each<[string, Partial<Admin.ListAddress<typeof Loans>>, string]>([
	['search', { search: 'saw & drill +1' }, 'search=saw+%26+drill+%2B1'],
	['a choice', { state: ['returned'] }, 'state=returned'],
	['two choices', { state: ['open', 'returned'] }, 'state=open&state=returned'],
	['a number', { copies: [{ from: 0, to: 0 }] }, 'copies=0..0'],
	['yes or no', { urgent: [false] }, 'urgent=false'],
	['a reference', { itemId: ['saw 1'] }, 'itemId=saw+1'],
	['two references', { itemId: ['saw 1', 'drill'] }, 'itemId=saw+1&itemId=drill'],
	['sort', { sort: 'fee.desc' }, 'sort=fee.desc'],
	['page and cursor', { page: 3, cursor: '12:a b' }, 'page=3&cursor=12%3Aa+b'],
	['page size', { page_size: 100 }, 'page_size=100'],
	['usual page size', { page_size: 25 }, 'page_size=25']
])('%s survives the address', (_, part, query) => {
	const address = { ...usual, ...part };
	expect(writeAddress(Loans, address)).toBe(query);
	expect(readAddress(Loans, query)).toEqual(address);
});

test.each([
	'state=lost',
	'copies=many',
	'urgent=perhaps',
	'sort=note.asc',
	'sort=copies.up',
	'page=0',
	'page=abc',
	'page_size=7',
	'state=open&state=lost',
	'state=',
	'note=x'
])('%s falls back to the default', (query) => {
	expect(readAddress(Loans, query)).toEqual(usual);
});

const Placed = Admin.Resource('Items', {
	schema: Schema.Struct({
		...Item.fields,
		shelfId: Schema.NullOr(Schema.String).pipe(Admin.refersTo(() => Item)),
		tagIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => Item))),
		size: Schema.NullOr(Schema.Literals(['small', 'large'])),
		sealed: Schema.NullOr(Schema.Boolean),
		madeIn: Schema.NullOr(Admin.Country()),
		colors: Admin.Choices({ red: 'Red', blue: 'Blue' }),
		words: Admin.Tags({ most: 5 }),
		came: Schema.NullOr(Schema.Int),
		left: Schema.Int
	}),
	right: MayEnter,
	reads,
	title: 'name',
	filters: ['size', 'sealed', 'madeIn', 'colors', 'words', 'came', 'left'],
	filterAs: { came: Admin.When, left: Admin.When }
});

test.each<[string, Partial<Admin.ListAddress<typeof Placed>>]>([
	['shelfId=', { shelfId: [null] }],
	['shelfId=a&shelfId=', { shelfId: ['a', null] }],
	['shelfId=null', { shelfId: ['null'] }],
	['tagIds=a&tagIds=b&tagIds=', { tagIds: ['a', 'b', null] }],
	['size=small&size=&size=large', { size: ['small', null, 'large'] }],
	['came=last+7+days', { came: ['last 7 days'] }],
	['came=last+7+days&came=', { came: ['last 7 days', null] }],
	['colors=red&colors=blue&colors=', { colors: ['red', 'blue', null] }],
	['words=old+oak&words=', { words: ['old oak', null] }]
])('an empty value in %s asks for the records without one', (query, part) => {
	const address = { ...readAddress(Placed, ''), ...part };
	expect(readAddress(Placed, query)).toEqual(address);
	expect(writeAddress(Placed, address)).toBe(query);
});

const PRESENT = { not: null } as const;

test.each<[string, Partial<Admin.ListAddress<typeof Placed>>]>([
	['shelfId=..', { shelfId: [PRESENT] }],
	['tagIds=..', { tagIds: [PRESENT] }],
	['tagIds=a&tagIds=..', { tagIds: ['a', PRESENT] }],
	['size=..', { size: [PRESENT] }],
	['size=&size=..', { size: [null, PRESENT] }],
	['sealed=..', { sealed: [PRESENT] }],
	['madeIn=..', { madeIn: [PRESENT] }],
	['colors=..', { colors: [PRESENT] }],
	['words=..', { words: [PRESENT] }],
	['came=..', { came: [PRESENT] }]
])('two dots in %s ask for the records with a value', (query, part) => {
	const address = { ...readAddress(Placed, ''), ...part };
	expect(readAddress(Placed, query)).toEqual(address);
	expect(writeAddress(Placed, address)).toBe(query);
});

test.each([
	'size=null',
	'size=small&size=tiny',
	'colors=green',
	'left=..',
	'left=',
	'left=last+7+days&left='
])('%s is no filter', (query) => {
	expect(readAddress(Placed, query)).toEqual(readAddress(Placed, ''));
});

const Offers = Admin.Resource('Items', {
	schema: Schema.Struct({
		...Item.fields,
		price: Schema.NullOr(Schema.Number),
		copies: Schema.Int,
		createdAt: Schema.NullOr(Schema.Int.annotate({ admin: { kind: 'dateTime' } })),
		due: Schema.NullOr(Schema.String.annotate({ admin: { kind: 'date' } })),
		note: Schema.String,
		code: Schema.String.check(Schema.isNonEmpty())
	}),
	right: MayEnter,
	reads: { ...reads, tally: { ...reads.total, queryName: 'OfferTally' } },
	title: 'name',
	filters: ['price', 'copies', 'createdAt', 'due', 'note', 'code']
});

test.each<[string, Partial<Admin.ListAddress<typeof Offers>>]>([
	['price=100..120', { price: [{ from: 100, to: 120 }] }],
	['price=100..', { price: [{ from: 100 }] }],
	['price=..120', { price: [{ to: 120 }] }],
	['price=-12.5..-0.25', { price: [{ from: -12.5, to: -0.25 }] }],
	['price=', { price: [null] }],
	['price=..5&price=90..&price=', { price: [{ to: 5 }, { from: 90 }, null] }],
	['createdAt=2026-12-01..2026-12-24', { createdAt: [{ from: '2026-12-01', to: '2026-12-24' }] }],
	['createdAt=last+7+days&createdAt=', { createdAt: ['last 7 days', null] }],
	['createdAt=this+month&createdAt=', { createdAt: ['this month', null] }],
	['due=2026-12-01..', { due: [{ from: '2026-12-01' }] }],
	['note=50+%25+off', { note: [{ contains: '50 % off' }] }],
	['note=1..2', { note: [{ contains: '1..2' }] }],
	['note=', { note: [null] }],
	['price=..', { price: [PRESENT] }],
	['createdAt=..', { createdAt: [PRESENT] }],
	['due=..', { due: [PRESENT] }]
])('%s asks for a span, a text or "no value", also after a reload', (query, part) => {
	const address = { ...readAddress(Offers, ''), ...part };
	expect(readAddress(Offers, query)).toEqual(address);
	expect(writeAddress(Offers, address)).toBe(query);
});

test('two dots stand for "has a value", and a text of two dots keeps its own address', () => {
	const asked = (note: Admin.ListAddress<typeof Offers>['note']) => {
		const query = writeAddress(Offers, { ...readAddress(Offers, ''), note });
		return [query, readAddress(Offers, query).note];
	};
	expect(asked([PRESENT])).toEqual(['note=..', [PRESENT]]);
	expect(asked([{ contains: '..' }])).toEqual(['note=+..', [{ contains: '..' }]]);
	expect(asked([{ contains: '...' }])).toEqual(['note=...', [{ contains: '...' }]]);
	expect(readAddress(Offers, 'code=..').code).toEqual([{ contains: '..' }]);
});

test.each([
	'copies=..',
	'price=120..100',
	'price=cheap..',
	'price=5',
	'price=1..2..3',
	'price=+..5',
	'price=Infinity..',
	'copies=',
	'createdAt=2026-02-30..',
	'createdAt=2026-12-24..2026-12-01',
	'createdAt=2026-12..',
	'createdAt=1..2',
	'createdAt=2026-12-24',
	'createdAt=this+hour',
	'due=last+7+days',
	'due=today',
	'note=+',
	'code='
])('%s narrows nothing', (query) => {
	expect(readAddress(Offers, query)).toEqual(readAddress(Offers, ''));
});

test.each(['Pacific/Kiritimati', 'Europe/Berlin'])(
	'the server hears that a week of the list is one in %s, and the address does not',
	(zone) => {
		vi.stubEnv('TZ', zone);
		const address = readAddress(Offers, 'createdAt=this+week&createdAt=');
		expect(Admin.listingOf(Offers, address).filters).toEqual({
			createdAt: [{ during: 'this week', zone }, null]
		});
		vi.unstubAllEnvs();
	}
);

describe('in Berlin', () => {
	afterEach(() => vi.unstubAllEnvs());

	test.each([
		['2026-03-29', '2026-03-28T23:00:00Z', 23],
		['2026-10-25', '2026-10-24T22:00:00Z', 25],
		['2026-12-24', '2026-12-23T23:00:00Z', 24]
	])('%s starts at %s and has %i hours', (day, start, hours) => {
		vi.stubEnv('TZ', 'Europe/Berlin');
		const address = readAddress(Offers, `createdAt=${day}..${day}&due=${day}..${day}`);
		const from = Date.parse(start);
		expect(Admin.listingOf(Offers, address).filters).toEqual({
			createdAt: [{ from, to: from + hours * 3_600_000 - 1 }],
			due: [{ from: day, to: day }]
		});
	});

	test('a metric counts the days of its span, and its link keeps them', () => {
		vi.stubEnv('TZ', 'Europe/Berlin');
		const days = { from: '2026-12-01', to: '2026-12-24' };
		const Christmas = Admin.Metric('Christmas', {
			of: Offers,
			filters: { price: [{ from: 100 }], due: [days], note: [{ contains: 'off' }] },
			period: 'createdAt'
		});
		const Old = Admin.Metric('Old', { of: Offers, filters: { createdAt: [days, null] } });
		expect(Admin.countedBy(Christmas, 'last 7 days')).toEqual({
			search: '',
			filters: { ...Christmas.filters, createdAt: ['last 7 days'] },
			by: null
		});
		expect(Admin.countedBy(Old, 'last 7 days').filters).toEqual({
			createdAt: [
				{ from: Date.parse('2026-11-30T23:00:00Z'), to: Date.parse('2026-12-24T23:00:00Z') - 1 },
				null
			]
		});
		expect(Admin.askedBy(Old, 'last 7 days')).toEqual({ createdAt: [days, null] });
	});

	test('a trend asks for today and the days before in the zone of the person, and its link has the same words', () => {
		vi.stubEnv('TZ', 'Europe/Berlin');
		const PerDay = Admin.Metric('PerDay', {
			of: Offers,
			period: 'createdAt',
			trend: true,
			average: 'price'
		} as { of: typeof Offers });
		expect(Admin.countedBy(PerDay, 'last 7 days')).toEqual({
			search: '',
			filters: {
				createdAt: [{ during: 'today and the 6 days before', zone: 'Europe/Berlin' }]
			},
			by: null,
			average: 'price',
			trend: { by: 'createdAt', zone: 'Europe/Berlin' }
		});
		for (const [period, words] of [
			['last 7 days', 'today and the 6 days before'],
			['last 30 days', 'today and the 29 days before'],
			['last 90 days', 'today and the 89 days before'],
			['last 12 months', 'today and the 364 days before']
		] as const) {
			expect(Admin.askedBy(PerDay, period)).toEqual({ createdAt: [words] });
			expect(readAddress(Offers, `createdAt=${words.replaceAll(' ', '+')}`).createdAt).toEqual([
				words
			]);
		}
	});
});

test('a trend over a named period counts up to now, as the number and its link do', () => {
	const options = { of: Offers, period: 'createdAt' } as const;
	const Made = Admin.Metric('Made', options);
	const PerDay = Admin.Metric('PerDay', { ...options, trend: true } as { of: typeof Offers });
	for (const metric of [Made, PerDay]) {
		expect(Admin.askedBy(metric, 'this month')).toEqual({ createdAt: ['this month'] });
		expect(Admin.countedBy(metric, 'this month').filters).toEqual({
			createdAt: [{ during: 'this month', zone: expect.any(String) }]
		});
	}
});

test('a dashboard offers the four periods that end now, until a developer names others', () => {
	const Made = Admin.Metric('Made', { of: Offers, period: 'createdAt' });
	const { periods, startsWith } = Admin.Dashboard('Usual', { metrics: [Made] });
	expect([periods, startsWith]).toEqual([
		['last 7 days', 'last 30 days', 'last 90 days', 'last 12 months'],
		'last 7 days'
	]);
	const Named = Admin.Dashboard('Named', { metrics: [Made], periods: ['today', 'this year'] });
	expect([Named.periods, Named.startsWith]).toEqual([['today', 'this year'], 'today']);
});

test('a period that the filter of a metric does not know stops the start', () => {
	const Left = Admin.Metric('Left', { of: Placed, period: 'left' } as never);
	const check = (periods: readonly [Admin.Period, ...Admin.Period[]]) => () =>
		checkDashboards({
			panelName: 'Test',
			dashboards: [Admin.Dashboard('Day', { metrics: [Left], periods })],
			resources: [Placed]
		});
	expect(check(['last 7 days', 'today'])).toThrow(
		'Left counts on Day during "today", and filterAs gives its period left values of its own.'
	);
	expect(check(['last 7 days'])).not.toThrow();
});

test('a metric with a value that its filter lacks, or with a number as its period, stops the start', () => {
	const metric = (options: object) => () =>
		Admin.Metric('Late', { of: Offers, ...options } as { of: typeof Offers });
	expect(metric({ filters: { price: [{ from: 9, to: 1 }] } })).toThrow(
		'Late has filters: { price: [{"from":9,"to":1}] }, and this filter of Items takes other values.'
	);
	expect(metric({ filters: { createdAt: [{ from: 5 }] } })).toThrow(
		'Late has filters: { createdAt: '
	);
	expect(metric({ filters: { due: ['last 7 days'] } })).toThrow('Late has filters: { due: ');
	expect(metric({ filters: { copies: [null] } })).toThrow('Late has filters: { copies: ');
	expect(metric({ period: 'price' })).toThrow(
		"Late has the period price, which is a number and no time. Annotate it with admin: { kind: 'dateTime' }"
	);
	expect(metric({ period: 'createdAt' })).not.toThrow();
});

test('a sum over a time, a goal of nothing and a trend over words of its own stop the start', () => {
	const metric =
		(options: object, of: Admin.AnyResource = Offers) =>
		() =>
			Admin.Metric('Late', { of, ...options } as { of: typeof Offers });
	expect(metric({ sum: 'createdAt' })).toThrow(
		'Late measures createdAt, which is a time. Use a field with an amount.'
	);
	expect(metric({ average: 'price', goal: 0 })).toThrow(
		'Late has the goal 0, and a goal is a number above 0.'
	);
	expect(metric({ period: 'came', trend: true }, Placed)).toThrow(
		'Late has a trend over came, and filterAs gives this filter values of its own. A trend asks for a span of days, so leave came out of filterAs.'
	);
	expect(metric({ sum: 'price', goal: 0.5 })).not.toThrow();
});

test('a span or a text that an address repeats is asked for once', () => {
	const address = readAddress(Offers, 'price=1..2&note=a&price=1..2&note=a&price=1..');
	expect(Admin.listingOf(Offers, address).filters).toEqual({
		price: [{ from: 1, to: 2 }, { from: 1 }],
		note: [{ contains: 'a' }]
	});
});

test('a value that an address repeats is asked for once', () => {
	const address = readAddress(Loans, 'state=open&state=returned&state=open');
	expect(Admin.listingOf(Loans, address).filters).toEqual({ state: ['open', 'returned'] });
});

test('one broken value leaves the others alone', () => {
	expect(readAddress(Loans, 'state=lost&page_size=50')).toEqual({
		...usual,
		page_size: 50
	});
});

test('a list without searchable fields has no search', () => {
	expect(readAddress(Items, 'search=saw').search).toBe('');
});

test('a list that nobody can sort opens and is sorted by its id', () => {
	const Unsorted = Admin.Resource('Items', {
		schema: Item,
		right: MayEnter,
		reads,
		title: 'name',
		sorts: []
	});
	const address = readAddress(Unsorted, '');
	expect(address).toEqual(readAddress(Items, ''));
	expect(Admin.listingOf(Unsorted, address).sort).toEqual({ by: 'id', descending: false });
});

test('a list starts in the order of its resource, and a person changes it', () => {
	const Newest = Admin.Resource('Loans', {
		schema: Loans.schema,
		right: MayEnter,
		reads,
		title: 'itemId',
		sorts: ['copies', 'fee'],
		sort: { by: 'fee', descending: true },
		person: Asking,
		access: Loans.access
	});
	const startOf = (resource: Admin.AnyResource, query = '') =>
		Admin.listingOf(resource, readAddress(resource, query)).sort;
	expect(Newest.sorts).toEqual(['fee', 'copies']);
	expect(startOf(Newest)).toEqual({ by: 'fee', descending: true });
	expect(startOf(Newest, 'sort=fee.asc')).toEqual({ by: 'fee', descending: false });
	expect(startOf(Newest, 'sort=copies.asc')).toEqual({ by: 'copies', descending: false });
	const forGuest = Admin.seenBy(Newest, { staff: false });
	expect(startOf(forGuest)).toEqual({ by: 'copies', descending: false });
});

test('the source gets search, filters and sort apart', () => {
	const address = readAddress(Loans, 'search=+saw+&state=open&itemId=7&sort=fee.desc&page=2');
	expect(Admin.listingOf(Loans, address)).toEqual({
		search: 'saw',
		filters: { state: ['open'], itemId: ['7'] },
		sort: { by: 'fee', descending: true },
		take: 25
	});
});

test('a filter with values of its own takes these and none of its field', () => {
	const Sized = Admin.Resource('Loans', {
		schema: Loans.schema,
		right: MayEnter,
		reads,
		title: 'itemId',
		filters: ['copies'],
		filterAs: { copies: Schema.Literals(['few', 'many']) }
	});
	const address = readAddress(Sized, 'copies=few');
	expect(Admin.listingOf(Sized, address).filters).toEqual({ copies: ['few'] });
	expect(writeAddress(Sized, address)).toBe('copies=few');
	expect(readAddress(Sized, 'copies=3')).toEqual(readAddress(Sized, ''));
});

test('a person who may not see a field has no column, filter or sort for it', () => {
	const Secret = Admin.Resource('Loans', {
		schema: Loans.schema,
		right: MayEnter,
		reads,
		title: 'itemId',
		list: ['itemId', 'fee', 'copies'],
		filters: ['copies', 'fee'],
		sorts: ['fee', 'copies'],
		person: Asking,
		access: Loans.access
	});
	const address = readAddress(Secret, 'sort=fee.desc');
	const [staff, guest] = [{ staff: true }, { staff: false }];

	const forGuest = Admin.seenBy(Secret, guest);
	expect(forGuest).toMatchObject({
		list: ['itemId', 'copies'],
		filters: ['copies'],
		sorts: ['copies']
	});
	expect(Admin.listingOf(forGuest, address).sort).toEqual({ by: 'copies', descending: false });
	const forStaff = Admin.seenBy(Secret, staff);
	expect(forStaff).toMatchObject({ list: Secret.list, filters: Secret.filters });
	expect(Admin.listingOf(forStaff, address).sort).toEqual({ by: 'fee', descending: true });

	const asked = (by: string, filters = {}) => ({ filters, sort: { by } });
	expect(Admin.hiddenIn(Secret, guest, asked('fee'))).toBe('fee');
	expect(Admin.hiddenIn(Secret, guest, asked('copies', { fee: [3] }))).toBe('fee');
	expect(
		Admin.hiddenIn(Secret, guest, asked('copies', { fee: undefined, copies: [1] }))
	).toBeUndefined();
	expect(Admin.hiddenIn(Secret, staff, asked('fee', { fee: [3] }))).toBeUndefined();
});

interface Viewed {
	readonly person: { readonly staff: boolean };
	readonly values: Partial<typeof Loans.schema.Type>;
}

const ruled = (rule: Admin.Rule<Viewed['person'], typeof Loans.schema.Type>) =>
	Admin.Resource('Loans', {
		schema: Loans.schema,
		right: MayEnter,
		reads,
		title: 'itemId',
		list: ['itemId', 'note'],
		search: ['itemId', 'note'],
		sorts: ['id', 'note'],
		person: Asking,
		access: { note: rule }
	});

test.each<[string, Parameters<typeof ruled>[0], boolean, boolean]>([
	[
		'asks for the person first',
		{ hidden: ({ person, values }) => !person.staff && values.state === 'returned' },
		true,
		false
	],
	[
		'asks for a choice first',
		{ hidden: ({ person, values }) => values.state === 'returned' && !person.staff },
		true,
		false
	],
	[
		'goes through two choices',
		{ hidden: ({ values: { state, urgent } }) => state === 'open' && urgent === true },
		false,
		false
	],
	['never hides', { readOnly: ({ values }) => values.state === 'open' }, true, true],
	['locks by the ID', { readOnly: ({ values }) => values.id !== undefined }, true, true],
	['locks by a number', { readOnly: ({ values }) => (values.copies ?? 0) > 3 }, true, true],
	['locks by the whole record', { readOnly: ({ values }) => 'fee' in values }, true, true],
	[
		'locks by one text and hides by another',
		{ hidden: ({ values }) => values.note === '', readOnly: ({ values }) => values.id === 'l1' },
		false,
		false
	],
	['depends on a text', { hidden: ({ values }) => values.id === 'l1' }, false, false],
	[
		'goes over the whole record',
		{ hidden: ({ values }) => Object.keys(values).length < 3 },
		false,
		false
	],
	[
		'catches its own failure',
		{
			hidden: ({ values }) => {
				try {
					return values.id === 'l1';
				} catch {
					return false;
				}
			}
		},
		false,
		false
	]
])('a rule that %s decides for whom the field sorts and searches', (_, rule, staff, guest) => {
	const Ruled = ruled(rule);
	for (const [person, may] of [
		[{ staff: true }, staff],
		[{ staff: false }, guest]
	] as const) {
		const seen = Admin.seenBy(Ruled, person);
		expect(seen.list).toEqual(['itemId', 'note']);
		expect(seen.sorts).toEqual(may ? ['id', 'note'] : ['id']);
		expect(seen.search).toEqual(may ? ['itemId', 'note'] : ['itemId']);
		const asked = Admin.hiddenIn(Ruled, person, { filters: {}, sort: { by: 'note' } });
		expect(asked).toBe(may ? undefined : 'note');
	}
});

import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { Asking, Item, Items, Loans, MayEnter, reads } from './testing/loans.ts';

const usual = Admin.decodeAddress(Loans, '');

test('an empty address is the default list, and the default list has an empty address', () => {
	expect(usual).toEqual({ search: '', sort: 'copies.asc', page: 1, page_size: 25 });
	expect(Admin.encodeAddress(Loans, usual)).toBe('');
});

test.each<[string, Partial<Admin.Address<typeof Loans>>, string]>([
	['search', { search: 'saw & drill +1' }, 'search=saw+%26+drill+%2B1'],
	['a choice', { state: 'returned' }, 'state=returned'],
	['a number', { copies: 0 }, 'copies=0'],
	['yes or no', { urgent: false }, 'urgent=false'],
	['a reference', { itemId: 'saw 1' }, 'itemId=saw+1'],
	['sort', { sort: 'fee.desc' }, 'sort=fee.desc'],
	['page and cursor', { page: 3, cursor: '12:a b' }, 'page=3&cursor=12%3Aa+b'],
	['page size', { page_size: 100 }, 'page_size=100']
])('%s survives the address', (_, part, query) => {
	const address = { ...usual, ...part };
	expect(Admin.encodeAddress(Loans, address)).toBe(query);
	expect(Admin.decodeAddress(Loans, query)).toEqual(address);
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
	'state=open&state=returned',
	'note=x'
])('%s falls back to the default', (query) => {
	expect(Admin.decodeAddress(Loans, query)).toEqual(usual);
});

test('an empty value is no filter', () => {
	const Placed = Admin.Resource('Items', {
		schema: Schema.Struct({
			...Item.fields,
			shelfId: Schema.NullOr(Schema.String).pipe(Admin.refersTo(() => Item)),
			size: Schema.NullOr(Schema.Literals(['small', 'large']))
		}),
		right: MayEnter,
		reads,
		title: 'name',
		filters: ['size']
	});
	const everything = Admin.decodeAddress(Placed, '');
	expect(Admin.decodeAddress(Placed, 'shelfId=null&size=null')).toEqual(everything);
	expect(Admin.decodeAddress(Placed, 'shelfId=a')).toEqual({ ...everything, shelfId: 'a' });
});

test('one broken value leaves the others alone', () => {
	expect(Admin.decodeAddress(Loans, 'state=lost&page_size=50')).toEqual({
		...usual,
		page_size: 50
	});
});

test('a list without searchable fields has no search', () => {
	expect(Admin.decodeAddress(Items, 'search=saw').search).toBe('');
});

test('a list that nobody can sort opens and is sorted by its id', () => {
	const Unsorted = Admin.Resource('Items', {
		schema: Item,
		right: MayEnter,
		reads,
		title: 'name',
		sorts: []
	});
	const address = Admin.decodeAddress(Unsorted, '');
	expect(address).toEqual(Admin.decodeAddress(Items, ''));
	expect(Admin.listingOf(Unsorted, address).sort).toEqual({ by: 'id', descending: false });
});

test('the source gets search, filters and sort apart', () => {
	const address = Admin.decodeAddress(
		Loans,
		'search=+saw+&state=open&itemId=7&sort=fee.desc&page=2'
	);
	expect(Admin.listingOf(Loans, address)).toEqual({
		search: 'saw',
		filters: { state: 'open', itemId: '7' },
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
	const address = Admin.decodeAddress(Sized, 'copies=few');
	expect(Admin.listingOf(Sized, address).filters).toEqual({ copies: 'few' });
	expect(Admin.encodeAddress(Sized, address)).toBe('copies=few');
	expect(Admin.decodeAddress(Sized, 'copies=3')).toEqual(Admin.decodeAddress(Sized, ''));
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
	const address = Admin.decodeAddress(Secret, 'sort=fee.desc');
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
	expect(Admin.hiddenIn(Secret, guest, asked('copies', { fee: 3 }))).toBe('fee');
	expect(Admin.hiddenIn(Secret, guest, asked('copies', { fee: null, copies: 1 }))).toBeUndefined();
	expect(Admin.hiddenIn(Secret, staff, asked('fee', { fee: 3 }))).toBeUndefined();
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

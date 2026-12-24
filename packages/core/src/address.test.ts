import { expect, test } from 'vitest';
import * as Admin from './index.ts';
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
	const address = Admin.decodeAddress(Loans, 'search=+saw+&state=open&sort=fee.desc&page=2');
	expect(Admin.listingOf(Loans, address)).toEqual({
		search: 'saw',
		filters: { state: 'open' },
		sort: { by: 'fee', descending: true },
		take: 25
	});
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

const ruled = (rule: (viewed: Viewed) => 'hidden' | 'readOnly' | 'open') =>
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
		({ person, values }) => (!person.staff && values.state === 'returned' ? 'hidden' : 'open'),
		true,
		false
	],
	[
		'asks for a choice first',
		({ person, values }) => (values.state === 'returned' && !person.staff ? 'hidden' : 'open'),
		true,
		false
	],
	[
		'goes through two choices',
		({ values: { state, urgent } }) => (state === 'open' && urgent ? 'hidden' : 'open'),
		false,
		false
	],
	['never hides', ({ values }) => (values.state === 'open' ? 'readOnly' : 'open'), true, true],
	['depends on a text', ({ values }) => (values.id === 'l1' ? 'hidden' : 'open'), false, false],
	[
		'goes over the whole record',
		({ values }) => (Object.keys(values).length > 3 ? 'open' : 'readOnly'),
		false,
		false
	],
	[
		'catches its own failure',
		({ values }) => {
			try {
				return values.id === 'l1' ? 'hidden' : 'open';
			} catch {
				return 'open';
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

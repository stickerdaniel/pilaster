import * as Domain from '@alchemy.run/domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	Records,
	type PersonId
} from './testing/workshop.ts';

const HOUR = 3_600_000;
const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};
const KINDS = ['memory', 'Postgres'] satisfies ReadonlyArray<keyof typeof STORES>;

const Rack = Schema.Struct({ id: Schema.String, name: Schema.String });
class ShelfRecord extends Records.Aggregate('Rack', {
	schema: Rack,
	right: MayBorrow
}) {}
const Loan = Schema.Struct({
	id: Schema.String,
	item: Schema.String,
	holder: Schema.String,
	state: Admin.Choice({ out: 'Out', back: 'Back' }),
	due: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	fee: Schema.Int,
	secret: Schema.Boolean
});
class LoanRecord extends Records.Aggregate('Loan', {
	schema: Loan,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: { fee: { hidden: ({ person }) => person.role === 'guest' } }
}) {}

const from = LoanRecord;
class Late extends Records.Filter('Late', {
	from,
	title: 'Due',
	choices: {
		overdue: { title: 'Overdue', where: ({ now }) => ({ state: 'out', due: { lt: now } }) },
		soon: {
			title: 'Within a day',
			where: ({ now }) => ({ state: 'out', due: { gte: now, lt: now + 24 * HOUR } })
		}
	}
}) {}
class Keeper extends Records.Filter('Keeper', {
	from,
	choices: { mine: { title: 'You', where: ({ person }) => ({ holder: person.name }) } }
}) {}
class Price extends Records.Filter('Price', {
	from,
	choices: {
		short: { title: 'Out', where: () => ({ state: 'out' }) },
		dear: { title: 'Dear', where: () => ({ OR: [{ fee: { gt: 10 } }] }) }
	}
}) {}
class Place extends Records.Filter('Place', {
	from,
	choices: {
		away: { title: 'Put away', where: () => ({ archived: true, holder: 'Cy' }) },
		out: { title: 'Out', where: () => ({ state: 'out' }) }
	}
}) {}
class Lent extends Records.Lens('Lent', {
	from,
	where: () => ({ state: 'out' }),
	filters: [Late, Place]
}) {}
class Priced extends Records.Lens('Priced', { from, where: () => ({}), filters: [Price] }) {}

class Loans extends Records.Resource('Loans', {
	from,
	right: { list: MayBorrow, record: MaySeeShelves },
	title: 'item',
	search: ['item'],
	sorts: ['item'],
	filters: ['state', Late, Keeper, Price, Place],
	lenses: [Lent, Priced],
	exports: MayBorrow
}) {}
const resources = Records.all(Loans);
class Library extends Domain.Model('Library', resources) {}
class LibraryApi extends Domain.Api('LibraryApi', { model: Library }) {}

const openLibrary = Effect.fn(function* (store: Layer.Layer<RecordStore>) {
	const time = yield* makeTime;
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Library.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.mergeAll(store, guardsLive, Layer.succeed(Clock.Clock, time.clock)))
		)
	);
	const as = (person: PersonId) =>
		LibraryApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(context));
	const [ada, bo, gil, pia] = yield* Effect.all([as('ada'), as('bo'), as('gil'), as('pia')]);
	return { time, ada, bo, gil, pia };
});
type Client = Effect.Success<ReturnType<typeof openLibrary>>['ada'];
type Asked = Parameters<Client['LoanCount']>[0];

const sort = { by: 'item', descending: false } as const;
const asking = (filters: Asked['filters'], others: Partial<Asked> = {}) => ({
	search: '',
	filters,
	...others
});
const itemsIn = (client: Client, asked: Asked) =>
	Effect.map(client.LoanPage({ ...asked, sort, take: 25, after: null }), ({ entries }) =>
		entries.map(({ record }) => record.item)
	);

const stocked = Effect.fn(function* (kind: keyof typeof STORES) {
	const library = yield* Effect.flatMap(STORES[kind], openLibrary);
	const { ada, time } = library;
	const now = time.now();
	const loan = { holder: 'Cy', state: 'out', due: now - HOUR, fee: 5, secret: false } as const;
	const lent = [
		{ ...loan, id: 'awl' },
		{ ...loan, id: 'bow', holder: 'Ada', fee: 20 },
		{ ...loan, id: 'cap', due: now + HOUR, holder: 'Bo' },
		{ ...loan, id: 'dye', state: 'back', holder: 'Ada' },
		{ ...loan, id: 'egg', secret: true },
		{ ...loan, id: 'fan' },
		{ ...loan, id: 'gem', due: now + 90 * HOUR },
		{ ...loan, id: 'hat', holder: 'Bo' }
	] as const;
	const sent = yield* Effect.forEach(lent, (one) => ada.CreateLoan({ ...one, item: one.id }));
	const archived = yield* Effect.forEach(['fan', 'hat'], (id) => ada.ArchiveLoan({ id }));
	const atLeast = [...sent, ...archived].flatMap(({ commits }) => commits);
	yield* ada.LoanCount(asking({}), { atLeast });
	return library;
});

describe.each(KINDS)('a filter by a condition over rows in %s', (kind) => {
	test('a person finds the overdue loans by a condition over two fields, in the list, the count, the last page, the tally and the export', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* stocked(kind);
				const asked = asking({ Late: ['overdue'] });
				expect(yield* itemsIn(ada, asked)).toEqual(['awl', 'bow', 'egg']);
				expect(yield* ada.LoanCount(asked)).toBe(3);
				const tally = yield* ada.LoanTally({ ...asked, by: 'state', sum: 'fee' });
				expect(tally).toMatchObject({ count: 3, parts: [{ value: 'out', count: 3 }] });
				expect(tally.figure?.now).toBe(30);
				expect(yield* ada.LoanLastPage({ ...asked, sort, take: 5 })).toBeNull();
				expect(yield* ada.LoanLastPage({ ...asking({}), sort, take: 5 })).not.toBeNull();
				const { rows } = yield* ada.LoanExport({ ...asked, fields: ['item'], sort, after: null });
				expect(rows.map(({ record }) => record['item'])).toEqual(['awl', 'bow', 'egg']);

				expect(yield* itemsIn(gil, asked)).toEqual(['awl', 'bow']);
				expect(yield* gil.LoanCount(asked)).toBe(2);
			})
		));

	test('two choices find the records of either, and a second filter narrows them', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* stocked(kind);
				const Late = ['overdue', 'soon'] as const;
				expect(yield* itemsIn(ada, asking({ Late }))).toEqual(['awl', 'bow', 'cap', 'egg']);
				expect(yield* itemsIn(ada, asking({ Late, Keeper: ['mine'] }))).toEqual(['bow']);
				expect(yield* itemsIn(ada, asking({ Late, state: ['back'] }))).toEqual([]);
				expect(yield* itemsIn(ada, asking({ Late }, { search: 'aw' }))).toEqual(['awl']);
			})
		));

	test('"mine" finds for each person their own records', () =>
		run(
			Effect.gen(function* () {
				const { ada, bo } = yield* stocked(kind);
				const asked = asking({ Keeper: ['mine'] });
				expect(yield* itemsIn(ada, asked)).toEqual(['bow', 'dye']);
				expect(yield* itemsIn(bo, asked)).toEqual(['cap']);
			})
		));

	test('the condition takes the time of the server at each request', () =>
		run(
			Effect.gen(function* () {
				const { ada, time } = yield* stocked(kind);
				const asked = asking({ Late: ['overdue'] });
				expect(yield* itemsIn(ada, asked)).not.toContain('cap');
				yield* time.jump('2 hours');
				expect(yield* itemsIn(ada, asked)).toEqual(['awl', 'bow', 'cap', 'egg']);
				expect(yield* ada.LoanCount(asked)).toBe(4);
			})
		));

	test('a choice that names archived finds archived records, and the choice beside it finds none', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* stocked(kind);
				const out = ['awl', 'bow', 'cap', 'egg', 'gem'];
				expect(yield* itemsIn(ada, asking({ Place: ['away'] }))).toEqual(['fan']);
				expect(yield* itemsIn(ada, asking({ Place: ['out'] }))).toEqual(out);
				const both = asking({ Place: ['away', 'out'] });
				expect(yield* itemsIn(ada, both)).toEqual(['awl', 'bow', 'cap', 'egg', 'fan', 'gem']);
				expect(yield* ada.LoanCount(both)).toBe(6);
				expect(yield* itemsIn(ada, asking({ Place: ['away'], Late: ['overdue'] }))).toEqual([
					'fan'
				]);
				const archived = [true] as const;
				expect(yield* itemsIn(ada, asking({ Place: ['out'], archived }))).toEqual(['fan', 'hat']);
			})
		));

	test('a lens that leaves archived records out does so for a choice that names them', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* stocked(kind);
				const lens = 'Lent';
				expect(yield* itemsIn(ada, asking({ Place: ['away'] }, { lens }))).toEqual([]);
				expect(yield* itemsIn(ada, asking({ Place: ['away', 'out'] }, { lens }))).not.toContain(
					'fan'
				);
			})
		));
});

const eachOf = (client: Client, asked: Asked) =>
	({
		list: itemsIn(client, asked),
		count: client.LoanCount(asked),
		tally: client.LoanTally({ ...asked, by: null }),
		'last page': client.LoanLastPage({ ...asked, sort, take: 5 }),
		export: client.LoanExport({ ...asked, fields: ['item'], sort, after: null })
	}) satisfies Record<string, Effect.Effect<unknown, unknown>>;

const refusalsOf = (client: Client, asked: Asked) =>
	Effect.forEach(Object.entries(eachOf(client, asked)), ([query, answer]) =>
		Effect.map(Effect.flip(answer as Effect.Effect<unknown, unknown>), (failure) => [
			query,
			JSON.parse(JSON.stringify(failure)) as { readonly _tag: string; readonly field?: string }
		])
	);
const unseen = (field: string) =>
	['list', 'count', 'tally', 'last page', 'export'].map((query) => [
		query,
		expect.objectContaining({ _tag: 'FieldUnseen', field })
	]);

test('a person from whom a field of one choice may be hidden gets no choice of the filter, and the server refuses its name', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* stocked('memory');
			expect(yield* itemsIn(ada, asking({ Price: ['dear'] }))).toEqual(['bow']);
			for (const choice of ['dear', 'short'] as const)
				expect(yield* refusalsOf(gil, asking({ Price: [choice] }))).toEqual(unseen('Price'));
		})
	));

test('a question that leaves the viewer out finds the filter closed, for each person', () => {
	for (const person of [{ role: 'staff' }, { role: 'guest' }]) {
		expect(Admin.seenBy(Loans, person).filters).toEqual(['state', 'archived']);
		expect(Admin.hiddenIn(Loans, person, { filters: { state: ['out'] } })).toBeUndefined();
		expect(Admin.hiddenIn(Loans, person, { filters: { Late: ['overdue'] } })).toBe('Late');
	}
});

test('a person with the right to the list alone is refused the filter by the count and the tally', () =>
	run(
		Effect.gen(function* () {
			const { pia } = yield* stocked('memory');
			expect(yield* pia.LoanCount(asking({}))).toBeGreaterThan(0);
			const refused = Object.fromEntries(yield* refusalsOf(pia, asking({ Late: ['overdue'] })));
			expect(refused).toMatchObject({ count: { _tag: 'FieldUnseen', field: 'Late' } });
		})
	));

test('a filter that a lens offers narrows its rows, and a closed one leaves the lens out', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* stocked('memory');
			const late = asking({ Late: ['overdue'] }, { lens: 'Lent' });
			expect(yield* itemsIn(ada, late)).toEqual(['awl', 'bow', 'egg']);
			expect(yield* itemsIn(gil, late)).toEqual(['awl', 'bow']);
			const keeper = asking({ Keeper: ['mine'] }, { lens: 'Lent' });
			expect(yield* refusalsOf(ada, keeper)).toEqual(unseen('Keeper'));
			const priced = asking({}, { lens: 'Priced' });
			expect(yield* itemsIn(ada, priced)).toHaveLength(6);
			for (const [, refusal] of yield* refusalsOf(gil, priced))
				expect(refusal).toMatchObject({ _tag: 'LensMissing', lens: 'Priced' });
		})
	));

test('a filter that cannot work stops the start and says what to do', () => {
	const start = (options: object) => () =>
		Records.Resource('Loans', { from, right: MayBorrow, title: 'item', ...options } as never);
	const where = () => ({});
	const choices = { all: { title: 'All', where } };
	const named = (name: string, others: object = {}) =>
		Records.Filter(name, { from, choices, ...others } as never);
	expect(start({ filters: [Late, 'state'], lenses: [] })).not.toThrow();
	for (const [name, taken] of [
		['due', 'a field'],
		['page', 'a part of the address'],
		['day', 'a part of the address'],
		['More', 'a group']
	] as const)
		expect(start({ filters: [named(name)], filterGroups: { More: [] } })).toThrow(
			`The filter ${name} of Loans is named like ${taken}. Give it another name`
		);
	expect(start({ filters: [Late, named('Late')] })).toThrow('Two filters of Loans are named Late');
	expect(start({ filters: [named('Other', { from: ShelfRecord })] })).toThrow(
		'The filter Other shows records of Rack, and Loans those of Loan. Add the filter to the resource of Rack'
	);
	expect(start({ filters: [named('Empty', { choices: {} })] })).toThrow(
		'The filter Empty of Loans has no choice'
	);
	expect(start({ filters: [Late], open: { Late: ['overdue'] } })).toThrow(
		'Loans counts as open by Late, a filter with a condition of its own. open takes the fields with a filter, so name the field that says it'
	);
	const lens = Records.Lens('Some', { from, where, filters: [Late] });
	const mistake =
		'The lens Some filters by Late, and Loans has no such filter. Add it to filters of Loans';
	expect(start({ lenses: [lens] })).toThrow(mistake);
	expect(start({ filters: [named('Late')], lenses: [lens] })).toThrow(mistake);
	const spread = { ...Late };
	expect(start({ filters: [spread] })).toThrow(
		'A filter of Loans is no filter. A spread copies nothing from a class, so declare it with Records.Filter'
	);
});

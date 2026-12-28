import * as Domain from '@alchemy.run/domain';
import * as Cause from 'effect/Cause';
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

class MemberRecord extends Records.Aggregate('Member', {
	schema: Schema.Struct({ id: Schema.String, name: Schema.String }),
	right: MayBorrow
}) {}
class LoanRecord extends Records.Aggregate('Loan', {
	schema: Schema.Struct({
		id: Schema.String,
		item: Schema.String,
		holder: Schema.String,
		state: Admin.Choice({ out: 'Out', back: 'Back' }),
		due: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
		fee: Schema.Int,
		secret: Schema.Boolean,
		lenderId: Schema.String.pipe(Admin.refersTo(() => MemberRecord.schema)),
		memberIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => MemberRecord.schema)))
	}),
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: { fee: { hidden: ({ person }) => person.role === 'guest' } }
}) {}

const from = LoanRecord;
class Overdue extends Records.Lens('Overdue', {
	from,
	where: ({ now }) => ({ state: 'out', due: { lt: now } }),
	list: ['item', 'due', 'state'],
	sort: { by: 'due' },
	filters: ['holder']
}) {}
class Mine extends Records.Lens('Mine', {
	from,
	where: ({ person }) => ({ holder: person.name }),
	sort: { by: 'holder' },
	right: MaySeeShelves
}) {}
class Dear extends Records.Lens('Dear', { from, where: () => ({ fee: { gt: 10 } }) }) {}
class ByFee extends Records.Lens('ByFee', { from, where: () => ({}), sort: { by: 'fee' } }) {}
class FeeAsked extends Records.Lens('FeeAsked', { from, where: () => ({}), filters: ['fee'] }) {}
class Shared extends Records.Lens('Shared', {
	from,
	where: () => ({ NOT: { memberIds: { isEmpty: true } } }) as object
}) {}
class PutAway extends Records.Lens('PutAway', { from, where: () => ({ archived: true }) }) {}

const lenses = [Overdue, Mine, Dear, ByFee, FeeAsked, Shared, PutAway];
class Loans extends Records.Resource('Loans', {
	from,
	right: MayBorrow,
	title: 'item',
	search: ['item'],
	sorts: ['item'],
	filters: ['state', 'due'],
	lenses
}) {}
class Members extends Records.Resource('Members', {
	from: MemberRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const resources = Records.all(Loans, Members);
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
	const [ada, gil, pia] = yield* Effect.all([as('ada'), as('gil'), as('pia')]);
	return { time, ada, gil, pia };
});
type Client = Effect.Success<ReturnType<typeof openLibrary>>['ada'];

const everything = { search: '', filters: {} } as const;
const sort = { by: 'item', descending: false } as const;
const byDue = { by: 'due', descending: false } as never;
const itemsIn = (
	client: Client,
	lens: string | undefined,
	asked: Partial<Parameters<Client['LoanPage']>[0]> = {}
) =>
	Effect.map(
		client.LoanPage({
			...everything,
			sort,
			take: 25,
			after: null,
			...(lens && { lens }),
			...asked
		}),
		({ entries }) => entries.map(({ record }) => record.item)
	);

const stocked = Effect.fn(function* (kind: keyof typeof STORES) {
	const library = yield* Effect.flatMap(STORES[kind], openLibrary);
	const { ada, time } = library;
	const now = time.now();
	const loan = { holder: 'Bo', state: 'out', due: now - HOUR, fee: 5, secret: false } as const;
	const lent = [
		{ ...loan, id: 'awl' },
		{ ...loan, id: 'bow', due: now - 2 * HOUR, holder: 'Ada', fee: 20 },
		{ ...loan, id: 'cap', due: now + HOUR, holder: 'Gil' },
		{ ...loan, id: 'dye', state: 'back', holder: 'Gil', secret: true },
		{ ...loan, id: 'egg', secret: true, fee: 30 },
		{ ...loan, id: 'fan' },
		{ ...loan, id: 'gem', due: now + 9 * HOUR }
	] as const;
	yield* ada.CreateMember({ id: 'desk', name: 'Desk' });
	const sent = yield* Effect.forEach(lent, (one) =>
		ada.CreateLoan({ ...one, item: one.id, lenderId: 'desk', memberIds: [] })
	);
	const { commits } = yield* ada.ArchiveLoan({ id: 'fan' });
	const atLeast = [...sent.flatMap((receipt) => receipt.commits), ...commits];
	yield* ada.LoanCount(everything, { atLeast });
	return library;
});

const askedOf = (client: Client, lens: string) => {
	const filtered = { ...everything, lens };
	return {
		list: client.LoanPage({ ...filtered, sort, take: 5, after: null }),
		count: client.LoanCount(filtered),
		tally: client.LoanTally({ ...filtered, by: null }),
		'numbers of rows': client.LoanTally({
			...filtered,
			by: null,
			each: { through: 'lenderId', by: 'due', ids: ['desk'] }
		}),
		'last page': client.LoanLastPage({ ...filtered, sort, take: 5 })
	} satisfies Record<string, Effect.Effect<unknown, unknown>>;
};

const KINDS = ['memory', 'Postgres'] satisfies ReadonlyArray<keyof typeof STORES>;

describe.each(KINDS)('a lens over rows in %s', (kind) => {
	test('lists, counts and pages the rows of its task that the person sees', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* stocked(kind);
				const lens = 'Overdue';
				expect(yield* itemsIn(ada, lens, { sort: byDue })).toEqual(['bow', 'awl', 'egg']);
				expect(yield* itemsIn(gil, lens, { sort: byDue })).toEqual(['bow', 'awl']);
				expect(yield* ada.LoanCount({ ...everything, lens })).toBe(3);
				expect(yield* gil.LoanCount({ ...everything, lens })).toBe(2);
				const byState = { ...everything, by: 'state', lens } as const;
				expect(yield* ada.LoanTally(byState)).toMatchObject({
					count: 3,
					parts: [{ value: 'out', count: 3 }]
				});
				expect(yield* gil.LoanTally(byState)).toMatchObject({
					count: 2,
					parts: [{ value: 'out', count: 2 }]
				});
				const all = { ...everything, by: null, lens } as const;
				const trend = { by: 'due', zone: 'Europe/Berlin' } as const;
				expect((yield* ada.LoanTally({ ...all, sum: 'fee' })).figure?.now).toBe(55);
				expect((yield* ada.LoanTally({ ...all, trend })).count).toBe(3);
				expect((yield* gil.LoanTally({ ...all, trend })).count).toBe(2);
				const each = { through: 'lenderId', by: 'due', ids: ['desk'] } as const;
				expect((yield* ada.LoanTally({ ...all, each })).each?.[0]?.now).toBe(3);
				expect((yield* gil.LoanTally({ ...all, each })).each?.[0]?.now).toBe(2);

				const last = { ...everything, sort, take: 5 } as const;
				expect(yield* ada.LoanLastPage({ ...last, lens })).toBeNull();
				expect(yield* ada.LoanLastPage(last)).not.toBeNull();
				expect(yield* itemsIn(ada, 'Mine')).toEqual(['bow']);
				expect(yield* itemsIn(gil, 'Mine')).toEqual(['cap']);
				expect(yield* itemsIn(ada, undefined)).toHaveLength(6);
			})
		));

	test('narrows by search and filters, and leaves out what is archived unless its task names it', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* stocked(kind);
				expect(yield* itemsIn(ada, 'Overdue', { search: 'aw' })).toEqual(['awl']);
				const filters = { holder: [{ contains: 'bo' }] } as never;
				expect(yield* itemsIn(ada, 'Overdue', { filters })).toEqual(['awl', 'egg']);
				expect(yield* itemsIn(ada, 'PutAway')).toEqual(['fan']);
				expect(yield* itemsIn(ada, 'Dear')).toEqual(['bow', 'egg']);
			})
		));

	test('takes the time of the server at each request', () =>
		run(
			Effect.gen(function* () {
				const { ada, time } = yield* stocked(kind);
				yield* time.jump('2 hours');
				expect(yield* itemsIn(ada, 'Overdue')).toEqual(['awl', 'bow', 'cap', 'egg']);
				expect(yield* ada.LoanCount({ ...everything, lens: 'Overdue' })).toBe(4);
			})
		));
});

test('each query refuses a lens in the same words, whether it is unknown or closed', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, pia } = yield* stocked('memory');
			const refused = [
				[ada, 'Lost'],
				[ada, 'Shared'],
				[pia, 'Mine'],
				[gil, 'Dear'],
				[gil, 'ByFee'],
				[gil, 'FeeAsked']
			] as const;
			for (const [client, lens] of refused)
				for (const [query, asked] of Object.entries(askedOf(client, lens))) {
					const answer = yield* Effect.result(asked as Effect.Effect<unknown, { _tag: string }>);
					expect([query, lens, JSON.parse(JSON.stringify(answer))]).toMatchObject([
						query,
						lens,
						{ _tag: 'Failure', failure: { _tag: 'LensMissing', lens } }
					]);
				}
			expect(yield* itemsIn(pia, 'Overdue')).toEqual(['awl', 'bow']);
			expect(yield* itemsIn(ada, 'ByFee')).toHaveLength(6);
		})
	));

test('a person whose lens is absent sorts the whole list by its field when they may see this field', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil, pia } = yield* stocked('memory');
			const by = (field: string) => ({ sort: { by: field, descending: true } as never });
			expect(yield* itemsIn(pia, undefined, by('holder'))).toEqual(['cap', 'gem', 'awl', 'bow']);
			expect(yield* itemsIn(ada, undefined, by('fee'))).toHaveLength(6);
			expect(yield* Effect.flip(itemsIn(gil, undefined, by('fee')))).toMatchObject({
				_tag: 'FieldUnseen',
				field: 'fee'
			});
		})
	));

test('a filter that a lens lacks is refused by its name, and so is the word on a resource without lenses', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* stocked('memory');
			const refusal = (call: Effect.Effect<unknown, unknown>) =>
				Effect.map(Effect.flip(Effect.sandbox(call)), Cause.pretty);
			const byState = { search: '', filters: { state: ['out'] } } as const;
			expect(yield* Effect.flip(ada.LoanCount({ ...byState, lens: 'Overdue' }))).toMatchObject({
				_tag: 'FieldUnseen',
				field: 'state'
			});
			const byHolder = { search: '', filters: { holder: [{ contains: 'Bo' }] } as never };
			expect(yield* Effect.flip(ada.LoanCount(byHolder))).toMatchObject({
				_tag: 'FieldUnseen',
				field: 'holder'
			});
			const lens = { ...everything, lens: 'Overdue' };
			expect(yield* refusal(ada.MemberCount(lens as typeof everything))).toContain('["lens"]');
			const mistyped = { ...everything, lense: 'Overdue' };
			expect(yield* refusal(ada.LoanCount(mistyped as typeof everything))).toContain('lense');
		})
	));

test('a list that gets a lens keeps its table and its rows', () =>
	run(
		Effect.gen(function* () {
			const { store } = yield* postgres.emptyDatabase;
			const stored = Layer.succeedContext(yield* Layer.build(store));
			const host = Layer.succeedContext(yield* Layer.build(Domain.InMemory));
			const Note = Records.Aggregate('Note', {
				schema: Schema.Struct({ id: Schema.String, text: Schema.String, place: Schema.Int }),
				right: MayBorrow
			});
			const First = Records.Lens('First', {
				from: Note,
				where: () => ({ place: { lt: 3 } }),
				sort: { by: 'place', descending: true },
				filters: ['place']
			});
			const open = Effect.fn(function* (some: ReadonlyArray<typeof First>) {
				const Notes = Records.Resource('Notes', {
					from: Note,
					right: MayBorrow,
					title: 'text',
					lenses: some
				});
				const notes = Records.all(Notes);
				const Pad = Domain.Model('Pad', notes);
				const context = yield* Layer.build(
					notes.guards.pipe(
						Layer.provideMerge(Pad.layer(notes.layer)),
						Layer.provideMerge(guardsLive),
						Layer.provide([host, stored])
					)
				);
				return yield* Domain.Api('PadApi', { model: Pad }).clientInProcess.pipe(
					Effect.provide(carry('ada')),
					Effect.provideContext(context)
				);
			});
			yield* Effect.gen(function* () {
				const { CreateNote, NoteCount } = yield* open([]);
				const sent = yield* Effect.forEach([1, 2, 3], (number) =>
					CreateNote({ id: `n-${number}`, text: `Note ${number}`, place: number })
				);
				yield* NoteCount(everything, { atLeast: sent.flatMap(({ commits }) => commits) });
			}).pipe(Effect.scoped);
			const { entries } = yield* Effect.gen(function* () {
				const { NotePage } = yield* open([First]);
				return yield* NotePage({
					...everything,
					lens: 'First',
					sort: { by: 'place', descending: true } as never,
					take: 25,
					after: null
				});
			}).pipe(Effect.scoped);
			expect(entries.map(({ record }) => record.id)).toEqual(['n-2', 'n-1']);
		})
	));

test('a lens with rows of its own leaves the queries, the sorts and the runs of its resource as they are', () =>
	run(
		Effect.gen(function* () {
			const Note = Records.Aggregate('Note', {
				schema: Schema.Struct({ id: Schema.String, text: Schema.String, place: Schema.Int }),
				right: MayBorrow
			});
			const Visit = Schema.Struct({
				id: Schema.String,
				noteId: Schema.String.pipe(Admin.refersTo(() => Note.schema)),
				place: Schema.Int
			});
			const listing = {
				filters: Schema.Struct({ place: Schema.optionalKey(Schema.Array(Schema.Int)) }),
				sort: Schema.Struct({ by: Schema.Literal('place'), descending: Schema.Boolean }),
				take: Schema.Int
			};
			const middleware = [MayBorrow] as const;
			const Visits = Admin.Lens('Visits', {
				schema: Visit,
				reads: {
					list: Domain.Query('VisitPage', {
						middleware,
						input: { ...listing, after: Schema.NullOr(Schema.String) },
						success: Admin.LensPage(Visit)
					}),
					total: Domain.Query('VisitCount', {
						middleware,
						input: { filters: listing.filters },
						success: Schema.Int
					}),
					lastPage: Domain.Query('VisitLastPage', {
						middleware,
						input: listing,
						success: Schema.NullOr(Schema.String)
					})
				},
				record: { of: Note.schema, by: 'noteId' },
				list: ['place'],
				sort: { by: 'place' },
				filters: ['place']
			});
			const Low = Records.Lens('Low', { from: Note, where: () => ({ place: { lt: 2 } }) });
			const open = Effect.fn(function* (some: ReadonlyArray<typeof Low | typeof Visits>) {
				const Notes = Records.Resource('Notes', {
					from: Note,
					right: MayBorrow,
					title: 'text',
					sorts: ['text'],
					onMany: ['Archive'],
					lenses: some
				});
				const notes = Records.all(Notes);
				const Pad = Domain.Model('Pad', notes);
				const context = yield* Layer.build(
					notes.guards.pipe(
						Layer.provideMerge(Pad.layer(notes.layer)),
						Layer.provideMerge(guardsLive),
						Layer.provide([
							Domain.InMemory,
							RecordStore.layerMemory,
							Layer.succeed(Records.People, { now: () => Effect.succeed(null) })
						])
					)
				);
				return yield* Domain.Api('PadApi', { model: Pad }).clientInProcess.pipe(
					Effect.provide(carry('ada')),
					Effect.provideContext(context)
				);
			});
			const visits = { ...everything, lens: 'Visits' };
			const said = (call: Effect.Effect<unknown, unknown>) =>
				Effect.map(Effect.flip(Effect.sandbox(call)), Cause.pretty);
			for (const [some, word] of [
				[[Visits], '["lens"]'],
				[[Low, Visits], 'LensMissing']
			] as const) {
				const client = yield* open(some);
				expect(yield* said(client.NoteCount(visits as typeof everything))).toContain(word);
				const all = { id: 'all', chosen: visits as typeof everything };
				expect(yield* said(client.ArchiveNoteOnMany(all))).toContain(word);
				const byPlace = { by: 'place', descending: false } as never;
				const page = { ...everything, sort: byPlace, take: 25, after: null } as const;
				expect(yield* said(client.NotePage(page))).toContain('["input"]["sort"]["by"]');
			}
		})
	));

type SomeLens = NonNullable<Parameters<typeof Records.Resource>[1]['lenses']>[number];
const startWith = (sorts: ReadonlyArray<'item' | 'fee'>, some: readonly SomeLens[]) => () =>
	Records.Resource('Loans', {
		from: LoanRecord,
		right: MayBorrow,
		title: 'item',
		sorts,
		lenses: some as never
	});
const where = () => ({});

test('a lens without an order that everybody may see stops the start, and one with its own starts', () => {
	const sorts = ['fee', 'item'] as const;
	const Prices = Records.Lens('Prices', { from, where, list: ['holder', 'due'] });
	expect(startWith(sorts, [Prices])).toThrow(
		'Every sort of Prices has an access rule, so a person may be left without an order. Add a sort that everybody may see, such as id.'
	);
	const Named = Records.Lens('Named', { from, where, list: ['item'] });
	const Dearest = Records.Lens('Dearest', { from, where, list: ['holder'], sort: { by: 'fee' } });
	expect(startWith(sorts, [Named, Dearest])).not.toThrow();
});

test('a lens in the order of an address stops the start', () => {
	const Yard = Records.Aggregate('Yard', {
		schema: Schema.Struct({ id: Schema.String, name: Schema.String, address: Admin.Address() }),
		right: MayBorrow
	});
	const Near = Records.Lens('Near', { from: Yard, where, sort: { by: 'address' } });
	expect(() =>
		Records.Resource('Yards', { from: Yard, right: MayBorrow, title: 'name', lenses: [Near] })
	).toThrow(
		'Near names or sorts its records by address, and this field holds several texts. Use another field for the title and the sorts'
	);
});

test('a lens that fits no list stops the start and says what to do', () => {
	const start = (...some: readonly SomeLens[]) => startWith(['item'], some);
	expect(start(Records.Lens('Lost', { from: MemberRecord, where }))).toThrow(
		'The lens Lost shows records of Member, and Loans those of Loan. Add the lens to the resource of Member'
	);
	expect(start(Mine, Mine)).toThrow('Two lenses of Loans are named Mine');
	expect(start({ ...Mine } as never)).toThrow('A lens of Loans is no lens');
	const Send = Domain.Command('SendLoan', {
		middleware: [MayBorrow],
		input: { id: Schema.String }
	});
	const Sent = Admin.Action('SendLoan', {
		command: Send,
		right: MayBorrow,
		on: LoanRecord.schema,
		title: 'Send',
		given: { id: 'id' }
	});
	expect(start(Records.Lens('Sent', { from, where, actions: [Sent] }))).toThrow(
		'The lens Sent offers SendLoan, which is no action of Loans. Add it to the actions of the resource'
	);
});

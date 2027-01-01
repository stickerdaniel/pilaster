import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { filterOf } from '#repo/core/internal';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { oneOf } from './one-of.ts';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import { openSigns } from './testing/signs.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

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

const orNull = <S extends Schema.Constraint>(schema: S) =>
	Schema.NullOr(schema).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));

const Plan = Schema.Struct({
	id: Schema.String,
	stage: Schema.Literals(['draft', 'final']),
	budget: Schema.Int,
	cost: Schema.Int,
	code: Schema.String,
	offer: orNull(Schema.Number),
	due: orNull(Schema.String.annotate({ admin: { kind: 'date' } })),
	came: orNull(Schema.Number.annotate({ admin: { kind: 'dateTime' } }))
});
class PlanRecord extends Records.Aggregate('Plan', {
	schema: Plan,
	right: MayBorrow,
	access: { budget: { hidden: ({ person }) => person.role === 'guest' } }
}) {}
class Plans extends Records.Resource('Plans', {
	from: PlanRecord,
	right: MayBorrow,
	title: 'id',
	search: ['code'],
	sorts: ['id', 'budget'],
	filters: ['stage', 'budget', 'code', 'offer', 'due', 'came']
}) {}
const Offer = Schema.Struct({
	id: Schema.String,
	price: Schema.NullOr(Schema.Number),
	came: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	state: Schema.Literals(['open', 'past']),
	note: Schema.String
});
const AskedOffers = Schema.Struct({
	price: filterOf(Offer.fields.price),
	came: filterOf(Offer.fields.came),
	state: filterOf(Offer.fields.state),
	note: filterOf(Offer.fields.note)
});

const resources = Records.all(Plans);
class Planning extends Domain.Model('Planning', resources) {}
class PlanningApi extends Domain.Api('PlanningApi', { model: Planning }) {}

const openPlans = Effect.fn(function* (store: Layer.Layer<RecordStore> = RecordStore.layerMemory) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Planning.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	);
	const as = (person: 'ada' | 'gil') =>
		PlanningApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(context));
	return { ada: yield* as('ada'), gil: yield* as('gil') };
});

const PRESENT = { not: null } as const;
const PLANS = [
	['1', 10, null, null, '50 % off'],
	['2', 20, -5, '2026-11-30', '50 off'],
	['3', 30, 12.5, '2026-12-01', '50 _ off'],
	['4', 40, 100, '2026-12-24', 'GROSSE STRASSE'],
	['5', 50, 120, '2026-12-25', 'Große Straße'],
	['6', 60, 120.5, null, ''],
	['7', 70, 99.99, '2027-01-01', 'back\\slash'],
	['8', 80, 110, '2026-12-24', '%50% OFF']
] as const;

const CASES = [
	['a span with both ends', { offer: [{ from: 100, to: 120 }] }, '854'],
	['a span with a start', { offer: [{ from: 110 }] }, '865'],
	['a span with an end', { offer: [{ to: 12.5 }] }, '32'],
	['a span below zero', { offer: [{ from: -5, to: -5 }] }, '2'],
	['no value of a number', { offer: [null] }, '1'],
	['two spans and no value', { offer: [{ to: 0 }, { from: 120.5 }, null] }, '621'],
	['a span that no record is in', { offer: [{ from: 1000 }] }, ''],
	['nothing at all', { offer: [] }, ''],
	['a span of days', { due: [{ from: '2026-12-01', to: '2026-12-24' }] }, '843'],
	['days from one on', { due: [{ from: '2026-12-25' }] }, '75'],
	['no day', { due: [null, { to: '2026-11-30' }] }, '621'],
	['a percent sign', { code: [{ contains: '50 % off' }] }, '1'],
	['an underscore', { code: [{ contains: '50 _' }] }, '3'],
	['a backslash', { code: [{ contains: 'K\\S' }] }, '7'],
	['upper and lower case', { code: [{ contains: ' off ' }] }, '8321'],
	['a sharp s', { code: [{ contains: 'STRAßE' }] }, '54'],
	['no text', { code: [null] }, '6'],
	[
		'one of two texts, or none',
		{ code: [{ contains: '%50' }, null, { contains: 'straß' }] },
		'8654'
	],
	['no text of two', { code: [] }, ''],
	['a number and no text', { offer: [PRESENT], code: [null] }, '6'],
	['two filters', { offer: [{ from: 100 }], code: [{ contains: 'o' }], budget: [{ to: 60 }] }, '54']
] as const;

describe.each(Object.keys(STORES) as ReadonlyArray<keyof typeof STORES>)('%s', (kind) => {
	const opened = Effect.suspend(() => Effect.flatMap(STORES[kind], openPlans));

	test('a span, a text and "no value" find the same records in each answer', () =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* opened;
				const sent = yield* Effect.forEach(PLANS, ([id, budget, offer, due, code]) =>
					ada.CreatePlan({
						id,
						cost: 1,
						stage: budget > 40 ? 'final' : 'draft',
						budget,
						offer,
						due,
						code
					})
				);
				yield* ada.PlanCount(
					{ search: '', filters: {} },
					{ atLeast: sent.flatMap(({ commits }) => commits) }
				);
				for (const [name, given, ids] of CASES) {
					const filtered = { search: '', filters: given as object };
					const listing = {
						...filtered,
						sort: { by: 'budget', descending: true },
						take: 5
					} as const;
					const first = yield* ada.PlanPage({ ...listing, after: null });
					const last = yield* ada.PlanPage({ ...listing, after: yield* ada.PlanLastPage(listing) });
					const { count, parts } = yield* ada.PlanTally({ ...filtered, by: 'stage' });
					const idsOf = ({ entries }: typeof first) =>
						entries.map(({ record }) => record.id).join('');
					expect(
						{
							first: idsOf(first),
							last: idsOf(last),
							count: yield* ada.PlanCount(filtered),
							tally: count,
							parts: parts.reduce((sum, part) => sum + part.count, 0)
						},
						name
					).toEqual({
						first: ids.slice(0, 5),
						last: ids.slice(0, 5),
						count: ids.length,
						tally: ids.length,
						parts: ids.length
					});
				}
				const searched = yield* ada.PlanCount({ search: 'STRAßE', filters: {} });
				expect(searched).toBe(2);

				const most = { search: '', filters: { budget: [{ from: 20 }] } } as const;
				const listing = { ...most, sort: { by: 'budget', descending: false }, take: 5 } as const;
				const end = yield* ada.PlanPage({ ...listing, after: yield* ada.PlanLastPage(listing) });
				expect(end.entries.map(({ record }) => record.id)).toEqual(['7', '8']);

				for (const call of [
					gil.PlanCount(most),
					gil.PlanPage({ ...listing, after: null }),
					gil.PlanLastPage(listing),
					gil.PlanTally({ ...most, by: null })
				])
					expect(yield* Effect.flip(call as Effect.Effect<unknown, unknown>)).toMatchObject({
						_tag: 'FieldUnseen',
						field: 'budget'
					});
			})
		));

	test('a span of moments has both ends, beside a period and "no value"', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const now = Date.now();
				const noon = Date.UTC(2026, 2, 29, 12);
				const sent = yield* Effect.forEach(
					Object.entries({
						before: noon - 1,
						first: noon,
						last: noon + 9,
						after: noon + 10,
						now,
						no: null
					}),
					([id, came]) =>
						ada.CreatePlan({ id, came, stage: 'draft', budget: 1, cost: 1, code: 'x' })
				);
				const atLeast = sent.flatMap(({ commits }) => commits);
				yield* ada.PlanCount({ search: '', filters: {} }, { atLeast });
				const found = (...came: ReadonlyArray<object | string | null>) =>
					Effect.map(
						ada.PlanPage({
							search: '',
							filters: { came } as object,
							sort: { by: 'id', descending: false },
							take: 25,
							after: null
						}),
						({ entries }) => entries.map(({ record }) => record.id)
					);
				expect(yield* found({ from: noon, to: noon + 9 })).toEqual(['first', 'last']);
				expect(yield* found({ to: noon })).toEqual(['before', 'first']);
				expect(yield* found({ to: noon - 1 }, 'last 7 days', null)).toEqual([
					'before',
					'no',
					'now'
				]);
			})
		));

	test('"has a value" finds the records that "no value" leaves out, in each answer', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const sent = yield* Effect.forEach(PLANS, ([id, budget, offer, due, code]) =>
					ada.CreatePlan({ id, cost: 1, stage: 'draft', budget, offer, due, code })
				);
				const atLeast = sent.flatMap(({ commits }) => commits);
				yield* ada.PlanCount({ search: '', filters: {} }, { atLeast });
				const answersTo = Effect.fn(function* (filters: object) {
					const filtered = { search: '', filters };
					const sort = { by: 'id', descending: false } as const;
					const listing = { ...filtered, sort, take: 25 } as const;
					const { entries } = yield* ada.PlanPage({ ...listing, after: null });
					const last = yield* ada.PlanPage({ ...listing, after: yield* ada.PlanLastPage(listing) });
					const ids = entries.map(({ record }) => record.id);
					expect(last.entries.map(({ record }) => record.id)).toEqual(ids);
					expect(yield* ada.PlanCount(filtered)).toBe(ids.length);
					expect(yield* ada.PlanTally({ ...filtered, by: 'stage' })).toMatchObject({
						count: ids.length
					});
					return ids.join('');
				});
				for (const [field, without, having] of [
					['offer', '1', '2345678'],
					['due', '16', '234578'],
					['code', '6', '1234578']
				] as const) {
					expect(yield* answersTo({ [field]: [null] }), field).toBe(without);
					expect(yield* answersTo({ [field]: [PRESENT] }), field).toBe(having);
				}
				expect(yield* answersTo({ offer: [PRESENT, { from: 110 }] })).toBe('2345678');
				expect(yield* answersTo({ code: [{ contains: 'back' }, PRESENT] })).toBe('1234578');
				expect(yield* answersTo({ offer: [PRESENT], due: [PRESENT] })).toBe('234578');
			})
		));

	test('"has a value" beside "no value" finds every record', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const sent = yield* Effect.forEach(PLANS, ([id, budget, offer, due, code]) =>
					ada.CreatePlan({ id, cost: 1, stage: 'draft', budget, offer, due, code })
				);
				const atLeast = sent.flatMap(({ commits }) => commits);
				for (const filters of [
					{ offer: [PRESENT, null] },
					{ due: [null, PRESENT, { from: '2027-01-01' }] },
					{ code: [PRESENT, null, { contains: 'back' }] }
				])
					expect(yield* ada.PlanCount({ search: '', filters }, { atLeast })).toBe(PLANS.length);
			})
		));

	test('a text in two languages has a value when one of them is filled in', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* Effect.flatMap(STORES[kind], openSigns);
				const none = { en: '', de: '', fr: '' };
				const sent = yield* Effect.forEach(
					[
						{ id: 'both', title: { ...none, en: 'Saw', de: 'Säge' } },
						{ id: 'german', title: { ...none, de: 'Säge' } },
						{ id: 'none', title: none }
					],
					(sign) => ada.client.CreateSign({ ...sign, body: none })
				);
				const atLeast = sent.flatMap(({ commits }) => commits);
				const count = (title: ReadonlyArray<null | typeof PRESENT>) =>
					ada.client.SignCount({ search: '', filters: { title } }, { atLeast });
				expect(yield* count([PRESENT])).toBe(2);
				expect(yield* count([null])).toBe(1);
			})
		));

	test('a query by hand finds them with the same values', () =>
		run(
			Effect.gen(function* () {
				const { table } = yield* RecordStore.pipe(
					Effect.provide(yield* Layer.build(yield* STORES[kind]))
				);
				const offers = yield* table({
					name: 'Offers',
					schema: Offer,
					search: [],
					filters: [],
					sorts: ['id']
				});
				const now = Date.UTC(2026, 11, 28);
				const rows = [
					{ id: 'a', price: 100, came: now - 1, state: 'past', note: '50 % off' },
					{ id: 'b', price: 120, came: now + 1, state: 'open', note: 'Now 50 % OFF' },
					{ id: 'c', price: null, came: now - 9 * 86_400_000, state: 'open', note: '' }
				] as const;
				yield* offers.write(rows.map((row) => ({ id: row.id, row, stream: row.id, seq: 1 })));
				const found = (asked: typeof AskedOffers.Type, at?: number) =>
					Effect.map(offers.all(oneOf(Schema.decodeSync(AskedOffers)(asked), at)), (all) =>
						all.map(({ id }) => id).toSorted()
					);
				expect(yield* found({ price: [{ from: 100, to: 119 }, null] })).toEqual(['a', 'c']);
				expect(yield* found({ note: [{ contains: '50 % off' }] })).toEqual(['a', 'b']);
				expect(yield* found({ note: [{ contains: 'now' }, null], price: [null] })).toEqual(['c']);
				expect(yield* found({ note: [null] })).toEqual(['c']);
				expect(yield* found({ note: [PRESENT] })).toEqual(['a', 'b']);
				expect(yield* found({ price: [PRESENT] })).toEqual(['a', 'b']);
				expect(yield* found({ price: [PRESENT, null] })).toEqual(['a', 'b', 'c']);
				expect(yield* found({ came: ['upcoming', { to: now - 5 }] }, now)).toEqual(['b', 'c']);
				expect(yield* found({ state: ['past'] })).toEqual(['a']);
				expect(yield* found({})).toEqual(['a', 'b', 'c']);
			})
		));
});

test('a request with a filter that the list lacks, or with a broken one, is refused by its name', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openPlans();
			const refusalOf = (ask: Effect.Effect<unknown, unknown>) =>
				Effect.map(Effect.flip(Effect.sandbox(ask)), String);
			const cost = { cost: [{ from: 1, to: 2 }] } as object;
			expect(yield* refusalOf(ada.PlanCount({ search: '', filters: cost }))).toContain(
				'at ["input"]["filters"]["cost"]'
			);
			for (const [field, value] of [
				['offer', { from: 120, to: 100 }],
				['offer', { from: '100' }],
				['offer', {}],
				['offer', 100],
				['offer', { contains: '1' }],
				['due', { from: '2026-12-24', to: '2026-12-01' }],
				['due', { from: '2026-02-30' }],
				['due', { from: 5 }],
				['code', { contains: ' ' }],
				['code', 'heron'],
				['budget', null],
				['budget', PRESENT],
				['offer', { not: 1 }]
			] as const) {
				const filters = { [field]: [value] } as object;
				expect(yield* refusalOf(ada.PlanCount({ search: '', filters }))).toContain(
					`at ["input"]["filters"]["${field}"]`
				);
			}
		})
	));

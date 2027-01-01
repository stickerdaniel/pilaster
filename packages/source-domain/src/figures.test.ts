import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { isDecimal, Money } from '#repo/core/internal';
import { RecordStore } from './store.ts';
import { startPostgres } from './testing/postgres.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BERLIN = 'Europe/Berlin';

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

const SaleFields = Schema.Struct({
	id: Schema.String,
	state: Schema.Literals(['open', 'paid', 'void']),
	price: orNull(Money('EUR')),
	weight: orNull(Schema.Finite.check(isDecimal(3))),
	cost: orNull(Schema.Int),
	at: orNull(Schema.Int.annotate({ admin: { kind: 'dateTime' } }))
});
class SaleRecord extends Records.Aggregate('Sale', {
	schema: SaleFields,
	right: MayBorrow,
	access: { cost: { hidden: ({ person }) => person.role === 'guest' } }
}) {}
class Sales extends Records.Resource('Sales', {
	from: SaleRecord,
	right: MayBorrow,
	title: 'id',
	sorts: ['id'],
	filters: ['state', 'at', 'price']
}) {}
const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
class NoteRecord extends Records.Aggregate('Note', {
	schema: Note,
	right: MayBorrow
}) {}
class Notes extends Records.Resource('Notes', {
	from: NoteRecord,
	right: MayBorrow,
	title: 'text'
}) {}

const resources = Records.all(Sales, Notes);
class Market extends Domain.Model('Market', resources) {}
class MarketApi extends Domain.Api('MarketApi', { model: Market }) {}

const openMarket = Effect.fn(function* (store: Layer.Layer<RecordStore> = RecordStore.layerMemory) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Market.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	);
	const as = (person: 'ada' | 'gil') =>
		MarketApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(context));
	return { ada: yield* as('ada'), gil: yield* as('gil') };
});

type Client = Effect.Success<ReturnType<typeof openMarket>>['ada'];
type Sale = Partial<(typeof SaleRecord)['schema']['Type']>;

const sells = Effect.fn(function* (client: Client, sales: readonly Sale[]) {
	const sent = yield* Effect.forEach(sales, (sale, index) =>
		client.CreateSale({ id: `s-${index}`, state: 'open', ...sale })
	);
	const atLeast = sent.flatMap(({ commits }) => commits);
	yield* client.SaleCount({ search: '', filters: {} }, { atLeast });
});

const all = { search: '', filters: {}, by: null } as const;
const berlin = (day: string, clock = '00:00', offset = '+01:00') =>
	Date.parse(`${day}T${clock}:00${offset}`);
const dayIn = (at: number) =>
	new Intl.DateTimeFormat('sv', { timeZone: BERLIN, dateStyle: 'short' }).format(at);
const spanned = (from: number, to: number, zone = BERLIN) =>
	({ ...all, filters: { at: [{ from, to }] }, trend: { by: 'at', zone } }) as const;

describe.each(Object.keys(STORES) as ReadonlyArray<keyof typeof STORES>)('%s', (kind) => {
	const opened = Effect.suspend(() => Effect.flatMap(STORES[kind], openMarket));

	test('a sum and an average leave out the empty values and keep the cents', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* sells(ada, [
					{ price: 0.1, weight: 1.001, state: 'paid' },
					{ price: 0.2, weight: 2.002, state: 'paid' },
					{ price: null, state: 'paid' },
					{ price: 1_000_000_000.7, state: 'open' },
					{ price: null, state: 'void' }
				]);
				expect(yield* ada.SaleTally({ ...all, sum: 'price' })).toEqual({
					count: 5,
					before: null,
					parts: [],
					figure: { now: 1_000_000_001, before: null, parts: [], steps: [] }
				});
				const paid = { ...all, filters: { state: ['paid'] } } as const;
				expect((yield* ada.SaleTally({ ...paid, sum: 'price' })).figure?.now).toBe(0.3);
				expect((yield* ada.SaleTally({ ...paid, average: 'price' })).figure?.now).toBe(0.15);
				expect((yield* ada.SaleTally({ ...paid, average: 'weight' })).figure?.now).toBe(1.5015);
				const none = { ...all, filters: { state: ['void'] } } as const;
				expect((yield* ada.SaleTally({ ...none, sum: 'price' })).figure?.now).toBe(0);
				expect((yield* ada.SaleTally({ ...none, average: 'price' })).figure?.now).toBe(null);
				expect(yield* ada.SaleTally(all)).toEqual({ count: 5, before: null, parts: [] });
			})
		));

	test('the parts of a sum or an average stand by their amount, and the empty one is the last', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* sells(ada, [
					{ price: 5, state: 'open' },
					{ price: 5, state: 'open' },
					{ price: 5, state: 'open' },
					{ price: 9, state: 'paid' },
					{ price: null, state: 'void' }
				]);
				const partsOf = ({ parts, figure }: Effect.Success<ReturnType<typeof ada.SaleTally>>) =>
					parts.map(({ value, count }, index) => [value, count, figure?.parts[index]]);
				const state = { ...all, by: 'state' } as const;
				expect(partsOf(yield* ada.SaleTally({ ...state, sum: 'price' }))).toEqual([
					['open', 3, 15],
					['paid', 1, 9],
					['void', 1, 0]
				]);
				const averages = yield* ada.SaleTally({ ...state, average: 'price' });
				expect(partsOf(averages)).toEqual([
					['paid', 1, 9],
					['open', 3, 5],
					['void', 1, null]
				]);
				expect(averages.figure?.now).toBe(6);
			})
		));

	test('the last value is the newest one by the time, beside the last one of the period before', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const now = Date.now();
				yield* sells(ada, [
					{ price: 30, at: now - DAY },
					{ price: 20.5, at: now - DAY },
					{ price: 90, at: now - 2 * DAY },
					{ price: null, at: now - HOUR },
					{ price: 7, at: now - 8 * DAY },
					{ price: 5, at: now - 9 * DAY },
					{ price: 1, at: null }
				]);
				const last = { of: 'price', by: 'at' } as const;
				const week = { ...all, filters: { at: ['last 7 days'] }, last } as const;
				expect(yield* ada.SaleTally(week)).toEqual({
					count: 4,
					before: 2,
					parts: [],
					figure: { now: 20.5, before: 7, parts: [], steps: [] }
				});
				const none = { ...all, filters: { state: ['void'] }, last } as const;
				expect((yield* ada.SaleTally(none)).figure?.now).toBe(null);
			})
		));

	test('a step of a trend shows its last value, and a step without one is a gap', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const [from, to] = [berlin('2026-11-02'), berlin('2026-11-06') - 1];
				yield* sells(ada, [
					{ price: 3, at: from },
					{ price: 2, at: from + DAY - 1 },
					{ price: 8, at: from + 2 * DAY },
					{ price: 9, at: from - 1 },
					{ price: null, at: to }
				]);
				const { count, figure } = yield* ada.SaleTally({
					...spanned(from, to),
					last: { of: 'price', by: 'at' }
				});
				expect(count).toBe(4);
				expect(figure?.steps.map(({ amount }) => amount)).toEqual([2, null, 8, null]);
				expect([figure?.now, figure?.before]).toEqual([8, 9]);
			})
		));

	test('a trend without days gives each reading in the order of its time, the newest 200 at most', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const start = berlin('2026-11-02');
				const readings = Array.from({ length: 203 }, (_, index) => ({
					price: index,
					at: start + ((index * 5) % 203) * HOUR
				}));
				yield* sells(ada, [...readings, { price: null, at: start }, { price: 4, at: null }]);
				const { count, before, figure } = yield* ada.SaleTally({
					...all,
					last: { of: 'price', by: 'at' },
					trend: { by: 'at', zone: BERLIN }
				});
				const newest = readings
					.toSorted((one, other) => one.at - other.at)
					.slice(3)
					.map(({ at, price }) => ({ from: at, to: at, amount: price }));
				expect(figure?.steps).toEqual(newest);
				expect([count, before]).toEqual([205, null]);
				expect([figure?.now, figure?.before]).toEqual([newest.at(-1)?.amount, null]);
			})
		));

	test('a number with a period has the amount of the period before', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const now = Date.now();
				yield* sells(ada, [
					{ price: 10, at: now - DAY },
					{ price: 20, at: now - 2 * DAY },
					{ price: 7, at: now - 8 * DAY },
					{ price: 900, at: now - 20 * DAY }
				]);
				const week = { ...all, filters: { at: ['last 7 days'] } } as const;
				const { count, before, figure } = yield* ada.SaleTally({ ...week, sum: 'price' });
				expect([count, before, figure?.now, figure?.before]).toEqual([2, 1, 30, 7]);
				const average = yield* ada.SaleTally({ ...week, average: 'price' });
				expect([average.figure?.now, average.figure?.before]).toEqual([15, 7]);
			})
		));

	test('30 days over the change to summer time are 30 bars, and the day of the change has 23 hours', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const from = berlin('2026-03-10');
				const to = berlin('2026-04-09', '00:00', '+02:00') - 1;
				yield* sells(ada, [
					{ at: from - 1, price: 1 },
					{ at: from, price: 2 },
					{ at: berlin('2026-03-29') - 1, price: 4 },
					{ at: berlin('2026-03-29'), price: 8 },
					{ at: berlin('2026-03-30', '00:00', '+02:00') - 1, price: 16 },
					{ at: berlin('2026-03-30', '00:00', '+02:00'), price: 32 },
					{ at: to, price: 64 },
					{ at: to + 1, price: 128 },
					{ at: null, price: 256 },
					{ at: berlin('2026-02-08'), price: 512 },
					{ at: berlin('2026-02-08') - 1, price: 1024 }
				]);
				const { count, before, figure } = yield* ada.SaleTally({
					...spanned(from, to),
					sum: 'price'
				});
				const steps = figure?.steps ?? [];
				expect(steps).toHaveLength(30);
				expect(steps.map((step) => (step.to + 1 - step.from) / HOUR)).toEqual(
					steps.map(({ from }) => (dayIn(from) === '2026-03-29' ? 23 : 24))
				);
				expect(
					steps.flatMap(({ from, amount }) => (amount === 0 ? [] : [[dayIn(from), amount]]))
				).toEqual([
					['2026-03-10', 2],
					['2026-03-28', 4],
					['2026-03-29', 24],
					['2026-03-30', 32],
					['2026-04-08', 64]
				]);
				expect([count, before]).toEqual([6, 2]);
				expect([figure?.now, figure?.before]).toEqual([126, 513]);
			})
		));

	test('90 days are 13 bars, the last one a whole week and the first one the 6 days that are left', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const [from, to] = [berlin('2026-11-01'), berlin('2027-01-30') - 1];
				const days = Array.from({ length: 90 }, (_, day) => ({ at: from + day * DAY + HOUR }));
				yield* sells(ada, days);
				const { count, figure } = yield* ada.SaleTally(spanned(from, to));
				const steps = figure?.steps ?? [];
				expect(steps.map(({ amount }) => amount)).toEqual([6, ...Array(12).fill(7)]);
				expect([dayIn(steps[0]?.to ?? 0), dayIn(steps[12]?.from ?? 0)]).toEqual([
					'2026-11-06',
					'2027-01-23'
				]);
				expect([count, figure?.now]).toEqual([90, 90]);
			})
		));

	test('more than 26 weeks are months, and an empty step is a zero in a count and a gap in an average', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const [from, to] = [berlin('2026-01-15'), berlin('2026-12-31') - 1];
				yield* sells(ada, [
					{ at: from, price: 10 },
					{ at: berlin('2026-03-01'), price: 30 },
					{ at: berlin('2026-03-05'), price: 50 },
					{ at: berlin('2026-05-05', '00:00', '+02:00'), price: null }
				]);
				const counted = yield* ada.SaleTally(spanned(from, to));
				expect(counted.figure?.steps.map(({ amount }) => amount)).toEqual([
					1, 0, 2, 0, 1, 0, 0, 0, 0, 0, 0, 0
				]);
				expect(counted.figure?.steps.map(({ from }) => dayIn(from)).slice(0, 3)).toEqual([
					'2026-01-15',
					'2026-02-01',
					'2026-03-01'
				]);
				const average = yield* ada.SaleTally({ ...spanned(from, to), average: 'price' });
				const nothing = Array(7).fill(null);
				expect(average.figure?.steps.map(({ amount }) => amount)).toEqual([
					10,
					null,
					40,
					null,
					null,
					...nothing
				]);
				expect(average.figure?.now).toBe(30);
			})
		));

	test('the last 30 days up to now touch 31 days, and each record is in one bar', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				const now = Date.now();
				yield* sells(ada, [
					{ at: now - 1000 },
					{ at: now - 15 * DAY },
					{ at: now - 30 * DAY + 60_000 },
					{ at: now - 30 * DAY - 1000 }
				]);
				const { count, before, figure } = yield* ada.SaleTally({
					...all,
					filters: { at: ['last 30 days'] },
					trend: { by: 'at', zone: BERLIN }
				});
				const amounts = figure?.steps.map(({ amount }) => amount) ?? [];
				expect(amounts).toHaveLength(31);
				expect([amounts[0], amounts.reduce((sum = 0, one) => (sum ?? 0) + (one ?? 0), 0)]).toEqual([
					1, 3
				]);
				expect([count, before, figure?.now]).toEqual([3, 1, 3]);
			})
		));

	test('a span without a beginning, an end or an end within a lifetime has a number and no bars', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* opened;
				yield* sells(ada, [{ at: 5 }, { at: Date.now() - DAY }]);
				const trend = { by: 'at', zone: BERLIN };
				for (const at of [
					['past'],
					[{ from: 0 }],
					[{ from: 0, to: 8.64e18 }],
					[{ from: -8.64e18, to: 8.64e15 }],
					['last 12 months', { from: 0, to: 9 }]
				] as const) {
					const { count, before, figure } = yield* ada.SaleTally({
						...all,
						filters: { at },
						trend
					});
					expect({ count, before, figure }).toEqual({
						count: 2,
						before: null,
						figure: { now: 2, before: null, parts: [], steps: [] }
					});
				}
			})
		));
});

test('a person from whom the cost is hidden gets no sum, no average and no last value of it', () =>
	run(
		Effect.gen(function* () {
			const { ada, gil } = yield* openMarket();
			yield* sells(ada, [{ cost: 10 }, { cost: 30 }]);
			expect((yield* ada.SaleTally({ ...all, sum: 'cost' })).figure?.now).toBe(40);
			for (const asked of [
				{ sum: 'cost' },
				{ average: 'cost' },
				{ last: { of: 'cost', by: 'at' } }
			])
				expect(
					yield* Effect.flip(Effect.asVoid(gil.SaleTally({ ...all, ...asked })))
				).toMatchObject({ _tag: 'FieldUnseen', field: 'cost' });
			expect((yield* gil.SaleTally({ ...all, sum: 'price' })).count).toBe(2);
		})
	));

test('a query refuses a zone that it does not know, a field that is no amount and a word that it lacks', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* openMarket();
			const refusalOf = (ask: Effect.Effect<unknown, unknown>) =>
				Effect.map(Effect.flip(Effect.sandbox(ask)), String);
			const asked = (more: object) => refusalOf(ada.SaleTally({ ...all, ...more } as typeof all));
			expect(yield* asked({ trend: { by: 'at', zone: 'Mars/Base' } })).toContain(
				'The server does not know the time zone Mars/Base.'
			);
			expect(yield* asked({ trend: { by: 'price', zone: BERLIN } })).toContain(
				'at ["input"]["trend"]["by"]'
			);
			for (const field of ['state', 'at', 'revision'])
				expect(yield* asked({ sum: field })).toContain('at ["input"]["sum"]');
			expect(yield* asked({ last: { of: 'state', by: 'at' } })).toContain(
				'at ["input"]["last"]["of"]'
			);
			const note = { ...all, sum: 'price' } as typeof all;
			expect(yield* refusalOf(ada.NoteTally(note))).toContain('at ["input"]["sum"]');
		})
	));

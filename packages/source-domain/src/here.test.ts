import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PRODUCT_NAME, type HereWord } from '#repo/core/internal';
import type { HereRows } from './here-rows.ts';
import { layerPostgres } from './postgres.ts';
import { RecordStore } from './store.ts';
import { openMarket } from './testing/market.ts';
import { startPostgres } from './testing/postgres.ts';
import { makeTime } from './testing/time.ts';

const TABLE = `${PRODUCT_NAME}_here`;
const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

type Market = Effect.Success<ReturnType<typeof openMarket>>;
type Client = Market['ada'];

const NOBODY = { others: [], count: 0, editsElsewhere: false };
const only = (name: string) => ({ others: [name], count: 1, editsElsewhere: false });

interface Place {
	readonly tab?: string;
	readonly resource?: string;
	readonly hidden?: boolean;
}

const asks = (client: Client, here: HereWord) =>
	Effect.map(client.PilasterPulse({ desk: null, here }), (answer) => answer.here);
const reads = (client: Client, id = 'mug', { resource = 'Products' }: Place = {}) =>
	asks(client, { _tag: 'Reads', resource, id });
const edits = (
	client: Client,
	id = 'mug',
	{ tab = 'one', resource = 'Products', hidden = false }: Place = {}
) => asks(client, { _tag: 'Edits', tab, resource, id, hidden });
const leaves = (client: Client, id = 'mug', tab = 'one', resource = 'Products') =>
	client.PilasterPulse({ desk: null, here: { _tag: 'Left', tab, resource, id } });

const inMemory = Effect.gen(function* () {
	const market = yield* openMarket();
	return { ...market, passes: (seconds: number) => market.time.jump(`${seconds} seconds`) };
});

const inPostgres = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const context = yield* Layer.build(client);
	const sql = Context.get(context, SqlClient);
	const market = yield* openMarket({ store: layerPostgres(Layer.succeedContext(context)) });
	return {
		...market,
		sql,
		passes: (seconds: number) =>
			Effect.asVoid(
				Effect.orDie(
					sql`UPDATE ${sql(TABLE)} SET until = until - make_interval(secs => ${seconds}::float8)`
				)
			),
		tables: Effect.map(
			sql<{ name: string }>`SELECT tablename AS name FROM pg_tables
				WHERE schemaname = current_schema()`,
			(found) => found.map(({ name }) => name)
		),
		rows: sql<{ person: string; tab: string; record: string }>`SELECT person, tab, record
			FROM ${sql(TABLE)} ORDER BY person, tab`
	};
});

type Opened = Omit<Market, 'rows'> & {
	readonly passes: (seconds: number) => Effect.Effect<void>;
};

describe.each([
	['memory', Effect.suspend((): Effect.Effect<Opened, unknown, Scope.Scope> => inMemory)],
	['Postgres', Effect.suspend((): Effect.Effect<Opened, unknown, Scope.Scope> => inPostgres)]
])('who edits a record, in %s', (_, open) => {
	test('a person reads who edits a record, and nobody reads who has it open', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, stock } = yield* open;
				const bo = yield* as('bo');
				yield* stock([{ id: 'mug' }, { id: 'cap' }]);
				yield* reads(bo);
				expect(yield* edits(ada)).toEqual(NOBODY);
				expect(yield* reads(bo)).toEqual(only('ada'));
				expect(yield* edits(ada)).toEqual(NOBODY);
				expect(yield* edits(bo)).toEqual(only('ada'));
				expect(yield* edits(ada)).toEqual(only('bo'));
				expect(yield* reads(bo, 'cap')).toEqual(NOBODY);
				yield* edits(ada, 'cap');
				expect(yield* edits(bo)).toEqual(NOBODY);
			})
		));

	test('a name goes at once with the last word of a tab, and after 75 seconds without one', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, stock, passes } = yield* open;
				const bo = yield* as('bo');
				yield* stock([{ id: 'mug' }]);
				yield* edits(ada);
				yield* leaves(ada);
				expect(yield* reads(bo)).toEqual(NOBODY);
				yield* edits(ada);
				yield* passes(74);
				expect(yield* reads(bo)).toEqual(only('ada'));
				yield* passes(1);
				expect(yield* reads(bo)).toEqual(NOBODY);
			})
		));

	test('a hidden tab with typed input holds the name for 150 seconds', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, stock, passes } = yield* open;
				const bo = yield* as('bo');
				yield* stock([{ id: 'mug' }]);
				yield* edits(ada, 'mug', { hidden: true });
				yield* passes(149);
				expect(yield* reads(bo)).toEqual(only('ada'));
				yield* passes(1);
				expect(yield* reads(bo)).toEqual(NOBODY);
			})
		));

	test('two tabs of one person are one name, and only this person reads about the other tab', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, stock } = yield* open;
				const bo = yield* as('bo');
				yield* stock([{ id: 'mug' }]);
				yield* edits(ada);
				expect(yield* reads(ada)).toEqual({ ...NOBODY, editsElsewhere: true });
				expect(yield* edits(ada, 'mug', { tab: 'two' })).toEqual({
					...NOBODY,
					editsElsewhere: true
				});
				expect(yield* edits(bo)).toEqual(only('ada'));
				yield* leaves(ada);
				expect(yield* edits(ada, 'mug', { tab: 'two' })).toEqual(only('bo'));
				expect(yield* reads(bo)).toEqual({ ...only('ada'), editsElsewhere: true });
			})
		));

	test('a person changes nothing with the tab of another one, or with a word that is late', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, stock } = yield* open;
				const [bo, cy] = [yield* as('bo'), yield* as('cy')];
				yield* stock([{ id: 'mug' }, { id: 'cap' }]);
				yield* edits(ada, 'mug', { tab: 'secret' });
				yield* leaves(bo, 'mug', 'secret');
				yield* edits(bo, 'cap', { tab: 'secret' });
				yield* leaves(ada, 'cap', 'secret');
				expect(yield* reads(cy)).toEqual(only('ada'));
			})
		));

	test('a hidden record and one that nobody has answer alike, and leave no trace of the person', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, stock } = yield* open;
				const cy = yield* as('cy');
				yield* stock([{ id: 'vase', secret: true }]);
				yield* edits(ada, 'vase');
				yield* edits(ada, 'nothing', { tab: 'other' });
				expect(yield* edits(cy, 'vase')).toEqual(NOBODY);
				expect(yield* edits(cy, 'nothing')).toEqual(NOBODY);
				expect(yield* edits(ada, 'vase')).toEqual(NOBODY);
			})
		));

	test.each(['Market/MayList', 'Market/MayOpen'])(
		'a person who loses %s reads no name from then on, and their own name goes',
		(right) =>
			run(
				Effect.gen(function* () {
					const { ada, as, people, stock } = yield* open;
					const bo = yield* as('bo');
					yield* stock([{ id: 'mug' }]);
					yield* edits(ada);
					expect(yield* edits(bo)).toEqual(only('ada'));
					people.set('bo', { id: 'bo', name: 'bo', role: 'seller', lacks: [right] });
					expect(yield* edits(bo)).toEqual(NOBODY);
					expect(yield* edits(ada)).toEqual(NOBODY);
				})
			)
	);

	test('a person without the right to change a record is nobody who edits it', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, openStall } = yield* open;
				const bo = yield* as('bo');
				yield* openStall('north');
				expect(yield* edits(ada, 'north', { resource: 'Stalls' })).toEqual(NOBODY);
				expect(yield* reads(bo, 'north', { resource: 'Stalls' })).toEqual(NOBODY);
			})
		));

	test('names three people in the order of their names, and counts them all', () =>
		run(
			Effect.gen(function* () {
				const { as, ada, people, stock } = yield* open;
				yield* stock([{ id: 'mug' }]);
				const ids = ['p5', 'p1', 'p4', 'p2', 'p3'];
				for (const id of ids) people.set(id, { id, name: id, role: 'seller', lacks: [] });
				yield* Effect.forEach(ids, (id) => Effect.flatMap(as(id), (client) => edits(client)));
				expect(yield* reads(ada)).toEqual({ ...NOBODY, others: ['p1', 'p2', 'p3'], count: 5 });
			})
		));

	test('a person who was forgotten is gone from every record, and nobody else is', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, forget, stock } = yield* open;
				const [bo, cy] = [yield* as('bo'), yield* as('cy')];
				yield* stock([{ id: 'mug' }]);
				yield* forget('ada');
				yield* edits(ada);
				yield* edits(bo);
				yield* forget('ada');
				expect(yield* reads(cy)).toEqual(only('bo'));
			})
		));

	test('a resource that Records does not know has no answer', () =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* open;
				expect(yield* reads(ada, 'mug', { resource: 'Elsewhere' })).toBeUndefined();
			})
		));
});

test.each([
	['a word it does not know', { _tag: 'Stay' }],
	['a tab of a person who only reads', { _tag: 'Reads' }],
	['a word for another person', { person: 'ada' }],
	['a time of its own', { seconds: 9_000 }],
	['a tab without a name', { tab: '' }],
	['a tab with a name of 65 letters', { tab: 'a'.repeat(65) }]
])('the server refuses %s', (_, changed) =>
	run(
		Effect.gen(function* () {
			const { ada, stock, tool } = yield* openMarket();
			yield* stock([{ id: 'mug' }]);
			const word = { _tag: 'Edits', tab: 'one', resource: 'Products', id: 'mug', hidden: false };
			const sent = yield* tool('bo', 'PilasterPulse', {
				desk: null,
				here: { ...word, ...changed }
			});
			expect(sent).toMatchObject({ isFailure: true });
			expect(yield* reads(ada)).toEqual(NOBODY);
		})
	)
);

describe('the table of those who edit', () => {
	test('is made by the first person who edits, and no other request makes it', () =>
		run(
			Effect.gen(function* () {
				const { ada, forget, stock, tables } = yield* inPostgres;
				yield* stock([{ id: 'mug' }]);
				yield* ada.PilasterPulse({ desk: null });
				expect(yield* reads(ada)).toEqual(NOBODY);
				yield* leaves(ada);
				yield* forget('ada');
				expect(yield* tables).not.toContain(TABLE);
				yield* edits(ada);
				expect(yield* tables).toContain(TABLE);
			})
		));

	test('has no row of a person who only reads, or who may not see the record', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, rows, stock } = yield* inPostgres;
				const cy = yield* as('cy');
				yield* stock([{ id: 'mug' }, { id: 'vase', secret: true }]);
				yield* edits(ada);
				yield* reads(cy);
				yield* edits(cy, 'vase');
				yield* edits(cy, 'nothing');
				expect(yield* rows).toEqual([{ person: 'ada', tab: 'one', record: 'mug' }]);
			})
		));

	test('holds 20 rows for 21 tabs of one person, and the oldest is gone', () =>
		run(
			Effect.gen(function* () {
				const { ada, rows, stock } = yield* inPostgres;
				yield* stock([{ id: 'mug' }]);
				const tabs = Array.from({ length: 21 }, (_, at) => `t${String(at).padStart(2, '0')}`);
				yield* Effect.forEach(tabs, (tab) => edits(ada, 'mug', { tab }));
				expect((yield* rows).map(({ tab }) => tab)).toEqual(tabs.slice(1));
			})
		));

	test('stays out of the log of the database, and drops what is over', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, passes, rows, sql, stock } = yield* inPostgres;
				const bo = yield* as('bo');
				yield* stock([{ id: 'mug' }, { id: 'cap' }]);
				yield* edits(ada);
				expect(
					yield* sql`SELECT relpersistence AS kept FROM pg_class
						WHERE oid = to_regclass(${TABLE})`
				).toEqual([{ kept: 'u' }]);
				yield* passes(75);
				yield* edits(bo, 'cap');
				expect(yield* rows).toEqual([{ person: 'bo', tab: 'one', record: 'cap' }]);
			})
		));

	const tabOf = (person: string) => ({
		person,
		name: person,
		tab: 'one',
		resource: 'Products'
	});
	const becomes = (
		rows: Effect.Effect<ReadonlyArray<{ readonly person: string }>, unknown>,
		people: readonly string[]
	) =>
		rows.pipe(
			Effect.repeat({
				until: ({ length }) => length === people.length,
				schedule: Schedule.spaced('10 millis')
			}),
			Effect.map((found) => expect(found.map(({ person }) => person)).toEqual(people))
		);

	test('empties itself when nobody edits any more, and keeps a name that is in time', () =>
		run(
			Effect.gen(function* () {
				const { ada, as, passes, rows, stock, time } = yield* inPostgres;
				const bo = yield* as('bo');
				yield* stock([{ id: 'mug' }, { id: 'cap' }]);
				yield* edits(ada);
				yield* edits(bo, 'cap', { hidden: true });
				yield* passes(75);
				yield* time.jump('150 seconds');
				yield* becomes(rows, ['bo']);
				yield* passes(75);
				yield* time.jump('150 seconds');
				yield* becomes(rows, []);
			})
		));

	test('loses the names of a server that stopped as soon as the next one runs, and those of the next', () =>
		run(
			Effect.gen(function* () {
				const { client } = yield* postgres.emptyDatabase;
				const sql = Context.get(yield* Layer.build(client), SqlClient);
				const serverOf = Effect.map(
					Layer.build(layerPostgres(Layer.fresh(client))),
					(context): HereRows => Context.get(context, RecordStore).here
				);
				const place = { ...tabOf('ada'), id: 'mug' };
				yield* Effect.scoped(Effect.flatMap(serverOf, (server) => server.edit(place, 0)));
				const time = yield* makeTime;
				const next = yield* Effect.provideService(serverOf, Clock.Clock, time.clock);
				const rows = sql<{ person: string }>`SELECT person FROM ${sql(TABLE)}`;
				const later = Effect.andThen(time.jump('150 seconds'), rows);
				expect(yield* rows).toEqual([{ person: 'ada' }]);
				yield* becomes(later, []);
				yield* Effect.provideService(next.edit(place, 0), Clock.Clock, time.clock);
				yield* becomes(later, []);
				for (let idle = 0; idle < 5; idle += 1) {
					yield* later;
					yield* Effect.sleep('25 millis');
				}
				yield* Effect.scoped(Effect.flatMap(serverOf, (server) => server.edit(place, 0)));
				expect(yield* rows).toEqual([{ person: 'ada' }]);
				yield* becomes(later, []);
			})
		));

	test('a record whose table does not fit tells nobody, and the rest of the answer stands', () =>
		run(
			Effect.gen(function* () {
				const { client } = yield* postgres.emptyDatabase;
				const context = yield* Layer.build(client);
				const sql = Context.get(context, SqlClient);
				yield* sql`CREATE TABLE "Products" (id text PRIMARY KEY, other text)`;
				const { ada } = yield* openMarket({ store: layerPostgres(Layer.succeedContext(context)) });
				const plain = yield* ada.PilasterPulse({ desk: null });
				const here = { _tag: 'Reads' as const, resource: 'Products', id: 'mug' };
				expect(yield* ada.PilasterPulse({ desk: null, here })).toEqual(plain);
			})
		));

	test('two servers make it at once, and of two people who start to edit at once one reads the other', () =>
		run(
			Effect.gen(function* () {
				const { client } = yield* postgres.emptyDatabase;
				const serverOf = Effect.map(
					Layer.build(layerPostgres(Layer.fresh(client))),
					(context): HereRows => Context.get(context, RecordStore).here
				);
				const [one, two] = [yield* serverOf, yield* serverOf];
				for (let round = 0; round < 40; round += 1) {
					const id = `r${round}`;
					const starts = (server: HereRows, person: string) =>
						Effect.andThen(
							server.edit({ ...tabOf(person), id }, 60),
							server.editors({ resource: 'Products', id })
						);
					const [first, second] = yield* Effect.all([starts(one, 'ada'), starts(two, 'bo')], {
						concurrency: 2
					});
					expect(first.length + second.length).toBeGreaterThan(2);
				}
			})
		));
});

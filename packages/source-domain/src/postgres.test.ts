import { PgClient } from '@effect/sql-pg';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { CurrentTransformer } from 'effect/sql/Statement';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
	countedBy,
	Languages,
	Parts,
	PRODUCT_NAME,
	refersTo,
	When,
	type After,
	type RecordSchema
} from '#repo/core/internal';
import { RecordStore, type Selection, type TableShape } from './store.ts';
import { startPostgres, tablesAlone } from './testing/postgres.ts';
import { openWorkshop, CratesPerShelf } from './testing/workshop.ts';

const Part = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	price: Schema.NullOr(Schema.Int)
});
type Part = typeof Part.Type;

const shape = {
	name: 'Parts',
	schema: Part,
	search: ['name'],
	filters: [],
	sorts: ['name', 'price']
};
const everything = { where: {} };
const BY_NAME = { by: 'name', descending: false };

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const openTable = <S extends RecordSchema = typeof Part>(
	store: Layer.Layer<RecordStore, unknown>,
	of: Partial<TableShape<S>> = {}
) =>
	run(
		Effect.flatMap(Layer.build(store), (context) =>
			Effect.provide(
				Effect.flatMap(RecordStore, (store) =>
					store.table({ ...shape, ...of } as unknown as TableShape<S>)
				),
				context
			)
		)
	);

const write = (price: number, seq: number, stream = 'Part/a') => ({
	id: 'a',
	row: { id: 'a', name: 'axle', price },
	stream,
	seq
});

test('two runners that open the table and write the same events at once keep the newest row', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const [one, two] = await Promise.all([
		openTable(tablesAlone(client)),
		openTable(tablesAlone(Layer.fresh(client)))
	]);
	const events = Array.from({ length: 40 }, (_, index) => write(index + 1, index + 1));
	await Promise.all(
		[one, two].flatMap((table) =>
			events.toReversed().flatMap((event) => [run(table.write([event])), run(table.write([event]))])
		)
	);
	expect(await run(one.all(everything))).toEqual([write(40, 40).row]);
});

test('a table made for other fields is neither read nor written, and says what differs', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const old = await openTable(tablesAlone(client));
	await run(old.write([write(3, 1)]));
	const { price, ...kept } = Part.fields;
	const schema = Schema.Struct({ ...kept, cost: price });
	const changed = await openTable(tablesAlone(Layer.fresh(client)), {
		schema,
		sorts: ['cost']
	});
	for (const ask of [
		changed.all(everything),
		changed.count(everything),
		changed.write([{ ...write(4, 2), row: { id: 'a', name: 'axle', cost: 4 } }])
	]) {
		const asked = await run(Effect.exit(Effect.asVoid<unknown, never, never>(ask)));
		expect(String(asked)).toMatch(/The table Parts .*lacks \[value\.cost.*has \[value\.price/);
	}
	expect(await run(old.all(everything))).toEqual([write(3, 1).row]);
});

test.each([
	['another language', { en: 'English', de: 'German', fr: 'French' }, 'words.title.fr text'],
	['another first language', { de: 'German', en: 'English' }, 'order.title.de text']
])('a table made before %s says so before it reads', async (_, languages, missing) => {
	const { client } = await run(postgres.emptyDatabase);
	const open = (names: Readonly<Record<string, string>>) =>
		openTable(tablesAlone(Layer.fresh(client)), {
			schema: Schema.Struct({ id: Schema.String, title: Languages(names).text(Schema.String) }),
			sorts: ['title']
		});
	const row = { id: 'a', title: { en: 'Saw', de: 'Säge' } };
	const old = await open({ en: 'English', de: 'German' });
	await run(old.write([{ ...write(3, 1), row }]));
	expect(await run(old.all(everything))).toEqual([row]);
	const changed = await open(languages);
	const asked = await run(Effect.exit(changed.all(everything)));
	expect(String(asked)).toContain(`It lacks [${missing}]`);
});

test('a field that comes to stored parts needs a first value, and the table says so', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const Size = Schema.Struct({ id: Schema.String, name: Schema.String });
	const open = (more: Schema.Struct.Fields) => {
		const part = Schema.Struct({ ...Size.fields, ...more }) as unknown as typeof Size;
		const schema = Schema.Struct({ id: Schema.String, sizes: Parts(part, { title: 'name' }) });
		return openTable(tablesAlone(Layer.fresh(client)), { schema, sorts: ['id'] });
	};
	const sizes = [{ id: 'm', name: 'M' }];
	const old = await open({});
	await run(old.write([{ ...write(3, 1), row: { id: 'a', sizes } }]));
	const filled = await open({ weight: Schema.NullOr(Schema.Int) });
	expect(await run(filled.all(everything))).toEqual([
		{ id: 'a', sizes: [{ id: 'm', name: 'M', weight: null }] }
	]);
	const lacking = await open({ weight: Schema.Int });
	expect(String(await run(Effect.exit(lacking.all(everything))))).toContain(
		'holds parts in sizes from before the field weight. Give weight a first value with Schema.withDecodingDefaultKey, or make it Schema.NullOr'
	);
});

test('a table whose order an older admin stored says so before it reads', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const sql = await run(Effect.provide(SqlClient, await run(Layer.build(client))));
	const old = await openTable(tablesAlone(client));
	await run(old.write([write(3, 1)]));
	for (const [now, before] of [
		['order.id', 'sort.id'],
		['order.name', 'sort.name'],
		['order.price', 'sort.price'],
		['words.name', 'search.name']
	] as const)
		await run(
			sql`ALTER TABLE "Parts" RENAME COLUMN ${sql.literal(`"${now}"`)} TO ${sql.literal(`"${before}"`)}`
		);
	const opened = await openTable(tablesAlone(Layer.fresh(client)));
	for (const ask of [opened.page(everything, BY_NAME, null, 5), opened.write([write(4, 2)])]) {
		const asked = await run(Effect.exit(Effect.asVoid<unknown, unknown, never>(ask)));
		expect(String(asked)).toMatch(/The table Parts .*Raise the version of its resource by one/);
	}
});

test('a new sort on the same fields keeps the rows', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const old = await openTable(tablesAlone(client), { sorts: [] });
	await run(old.write([write(3, 1)]));
	const sorted = await openTable(tablesAlone(Layer.fresh(client)));
	expect(await run(sorted.all(everything))).toEqual([write(3, 1).row]);
});

test('a table with a reference and without a sort opens and finds its rows', async () => {
	const { store } = await run(postgres.emptyDatabase);
	const Shelf = Schema.Struct({ id: Schema.String });
	const schema = Schema.Struct({
		...Part.fields,
		shelfId: Schema.String.pipe(refersTo(() => Shelf))
	});
	const table = await openTable(store, { name: 'Unsorted', schema, sorts: [] });
	const row = { ...write(3, 1).row, shelfId: '7' };
	await run(table.write([{ ...write(3, 1), row }]));
	expect(await run(table.all({ where: { shelfId: '7' } }))).toEqual([row]);
});

test('a panel on an older table gets the new index of a link, loses the old one, and goes back when the link is gone', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const sql = Context.get(await run(Layer.build(client)), SqlClient);
	const refers = Schema.String.pipe(refersTo(() => Part));
	const schema = Schema.Struct({ id: Schema.String, roomId: refers, personId: refers });
	const row = { id: 'k', roomId: 'attic', personId: 'ann' };
	const rows: Array<typeof row> = [];
	const open = async (more: Partial<TableShape<typeof schema>>) => {
		const of = { name: 'Keys', schema, search: [], sorts: ['id'], ...more };
		const table = await openTable(tablesAlone(Layer.fresh(client)), of);
		expect(await run(table.all({ where: { roomId: 'attic' } }))).toEqual(rows);
		const found = await run(
			sql<{ readonly made: string }>`SELECT indexdef AS made FROM pg_indexes
				WHERE tablename = 'Keys' AND indexdef LIKE '%value.%'`
		);
		const columns = found.map(({ made }) => made.replace(/^.*USING btree /su, ''));
		return { table, columns };
	};
	const old = await open({});
	const [byRoom, byPerson] = ['roomId', 'personId'].map(
		(field) => `("value.${field}", "order.id", id)`
	);
	const kept = 'WHERE ("row" IS NOT NULL)';
	expect(old.columns.toSorted()).toEqual([`${byPerson} ${kept}`, `${byRoom} ${kept}`]);
	await run(old.table.write([{ id: 'k', row, stream: 'Key/k', seq: 1 }]));
	rows.push(row);
	const { columns } = await open({ ends: ['roomId', 'personId'] });
	expect(columns.toSorted()).toEqual([
		`${byPerson} INCLUDE ("value.roomId") ${kept}`,
		`${byRoom} INCLUDE ("value.personId") ${kept}`
	]);
	expect((await open({})).columns.toSorted()).toEqual(old.columns.toSorted());
});

test('an older table gets the archived mark into the index of its reference, and loses the old index', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const sql = Context.get(await run(Layer.build(client)), SqlClient);
	const roomId = Schema.String.pipe(refersTo(() => Part));
	const schema = Schema.Struct({ id: Schema.String, roomId, archived: Schema.Boolean });
	const of = { name: 'Bookings', schema, search: [], sorts: ['id'] };
	const row = { id: 'b', roomId: 'attic', archived: false };
	const byRoom = sql<{ readonly name: string; readonly made: string }>`
		SELECT indexname AS name, indexdef AS made FROM pg_indexes
		WHERE schemaname = current_schema() AND indexdef LIKE '%btree ("value.roomId"%'`;
	const table = await openTable(tablesAlone(client), of);
	await run(table.write([{ id: 'b', row, stream: 'Booking/b', seq: 1 }]));
	for (const { name } of await run(byRoom)) await run(sql`DROP INDEX ${sql(name)}`);
	await run(sql`CREATE INDEX "3523662922 Bookings roomId id" ON "Bookings" ("value.roomId", "order.id", id)
		WHERE "row" IS NOT NULL`);
	for (const sorts of [
		['id', 'archived'],
		['archived', 'id'],
		['id', 'archived']
	]) {
		const later = await openTable(tablesAlone(Layer.fresh(client)), { ...of, sorts });
		expect(await run(later.all({ where: { roomId: 'attic' } }))).toEqual([row]);
		const found = await run(byRoom);
		expect(found.map(({ made }) => made.replace(/^.*USING btree /su, ''))).toEqual([
			`("value.roomId", "order.${sorts[0]}", id) INCLUDE ("value.archived") WHERE ("row" IS NOT NULL)`
		]);
	}
});

test('the store opens no connection before the first call, and finds a database that comes later', async () => {
	let isUp = false;
	const { client } = await run(postgres.emptyDatabase);
	const later = Layer.unwrap(
		Effect.suspend(() => (isUp ? Effect.succeed(client) : Effect.fail('no database yet')))
	);
	const table = await openTable(tablesAlone(later));
	expect(String(await run(Effect.exit(table.count(everything))))).toContain('no database yet');
	isUp = true;
	expect(await run(table.count(everything))).toBe(0);
});

test('a name that Postgres would cut is refused', async () => {
	const { store } = await run(postgres.emptyDatabase);
	const table = await openTable(store, { name: 'Parts'.repeat(13) });
	expect(String(await run(Effect.exit(table.count(everything))))).toContain('63 bytes');
});

test('a resource shows, sorts, searches and offers its records from Postgres', async () => {
	const { store } = await run(postgres.emptyDatabase);
	const found = await run(
		Effect.gen(function* () {
			const { client } = yield* Effect.flatMap(openWorkshop(store), ({ as }) => as('ada'));
			const tool = { shelfId: 'wall', supplier: 'Hartwell', note: null, secret: false };
			const saved = [
				yield* client.CreateShelf({ id: 'wall', name: 'Wall', locked: false }),
				yield* client.CreateTool({ id: 'saw', name: 'Saw', price: 60, ...tool }),
				yield* client.CreateTool({ id: 'axe', name: 'Axe', price: null, ...tool }),
				yield* client.CreateTool({ id: 'drill', name: 'Drill', price: 40, ...tool })
			];
			const atLeast = saved.flatMap(({ commits }) => commits);
			const listing = {
				search: '',
				filters: {},
				sort: { by: 'price', descending: true },
				take: 25,
				after: null
			} as const;
			yield* client.ToolCount({ search: '', filters: {} }, { atLeast });
			return {
				page: yield* client.ToolPage(listing),
				byShelf: yield* client.ToolCount({ search: 'WALL', filters: {} }),
				shelves: yield* client.ToolChoices({ field: 'shelfId', search: 'wa' })
			};
		})
	);
	expect(found.page.entries.map(({ record, labels }) => [record.name, labels])).toEqual([
		['Saw', { shelfId: 'Wall' }],
		['Drill', { shelfId: 'Wall' }],
		['Axe', { shelfId: 'Wall' }]
	]);
	expect(found.byShelf).toBe(3);
	expect(found.shelves.entries).toEqual([{ id: 'wall', label: 'Wall' }]);
});

test.each(['memory', 'Postgres'])(
	'a count leaves records out, and an id that the person cannot see changes no answer, from %s',
	async (kind) => {
		const { store } = await run(postgres.emptyDatabase);
		const tool = { shelfId: 'wall', price: 40, supplier: 'Hartwell', note: null };
		await run(
			Effect.gen(function* () {
				const { as } = yield* openWorkshop(kind === 'memory' ? undefined : store);
				const [ada, gil] = yield* Effect.all([as('ada'), as('gil')]);
				yield* ada.client.CreateShelf({ id: 'wall', name: 'Wall', locked: false });
				const made = yield* Effect.forEach(['drill', 'saw', 'laser'], (id) =>
					ada.client.CreateTool({ id, ...tool, name: `The ${id}`, secret: id === 'laser' })
				);
				const atLeast = made.flatMap(({ commits }) => commits);
				yield* ada.client.ToolCount({ search: '', filters: {} }, { atLeast });
				const count = ({ tools }: typeof ada, search: string, ...except: readonly string[]) =>
					tools.total({ search, filters: {}, except });
				expect(yield* count(ada, '')).toBe(3);
				expect(yield* count(ada, '', 'drill', 'laser')).toBe(1);
				expect(yield* count(ada, 'saw', 'drill', 'laser')).toBe(1);
				expect(yield* count(ada, 'saw', 'saw')).toBe(0);
				for (const left of ['laser', 'nobody has it']) {
					expect(yield* count(gil, '', left)).toBe(2);
					expect(yield* count(gil, 'laser', left)).toBe(0);
					expect(yield* count(gil, '', left, 'saw')).toBe(1);
				}
			})
		);
	}
);

test.each(['memory', 'Postgres'])(
	'a filter by a time gives the records of those days, and a tally the days before, from %s',
	async (kind) => {
		const { store } = await run(postgres.emptyDatabase);
		const found = await run(
			Effect.gen(function* () {
				const { as } = yield* openWorkshop(kind === 'memory' ? undefined : store);
				const [{ client }, guest] = yield* Effect.all([as('ada'), as('gil')]);
				const now = Date.now();
				const days = { tomorrow: 1, today: -0.1, recently: -10, earlier: -40, never: null };
				for (const id of ['open', 'wall'])
					yield* client.CreateShelf({ id, name: id, locked: false });
				const crates = yield* Effect.forEach(Object.entries(days), ([id, day]) =>
					client.CreateCrate({
						id,
						shelfId: id === 'today' ? 'wall' : 'open',
						came: day === null ? null : now + day * 86_400_000,
						left: null
					})
				);
				const atLeast = crates.flatMap(({ commits }) => commits);
				const came = (when: When) => ({ search: '', filters: { came: [when] } });
				yield* client.CrateCount({ search: '', filters: {} }, { atLeast });
				const both = { came: ['last 30 days'], left: ['last 7 days'] } as const;
				return {
					counts: yield* Effect.forEach(When.literals, (when) =>
						Effect.map(client.CrateCount(came(when)), (count) => [when, count])
					),
					page: yield* client.CratePage({
						...came('last 30 days'),
						sort: { by: 'id', descending: false },
						take: 25,
						after: null
					}),
					month: yield* client.CrateTally(countedBy(CratesPerShelf, 'last 30 days')),
					lately: yield* client.CrateCount({
						search: '',
						filters: { came: ['last 7 days', 'upcoming'] }
					}),
					unsent: yield* client.CrateCount({ search: '', filters: { came: ['upcoming', null] } }),
					past: yield* client.CrateTally({ ...came('past'), by: null }),
					both: yield* client.CrateTally({ search: '', filters: both, by: null }),
					refused: yield* Effect.flip(
						guest.client.CrateCount({ search: '', filters: { left: ['past'] } })
					)
				};
			})
		);
		expect(Object.fromEntries(found.counts)).toEqual({
			upcoming: 1,
			past: 3,
			'last 7 days': 1,
			'last 30 days': 2,
			'last 90 days': 3,
			'last 12 months': 3
		});
		expect(found.page.entries.map(({ record }) => record.id)).toEqual(['recently', 'today']);
		expect(found.month).toEqual({
			count: 2,
			before: 1,
			parts: [
				{ value: 'open', label: 'open', count: 1 },
				{ value: 'wall', label: 'wall', count: 1 }
			]
		});
		expect(found.lately).toBe(2);
		expect(found.unsent).toBe(2);
		expect(found.past).toMatchObject({ count: 3, before: null });
		expect(found.both).toMatchObject({ count: 0, before: null });
		expect(found.refused).toMatchObject({ _tag: 'FieldUnseen', field: 'left' });
	}
);

interface Plan {
	readonly 'Node Type': string;
	readonly 'Actual Rows': number;
	readonly 'Actual Loops': number;
	readonly 'Rows Removed by Filter'?: number;
	readonly 'Rows Removed by Join Filter'?: number;
	readonly 'Shared Hit Blocks': number;
	readonly 'Shared Read Blocks': number;
	readonly Plans?: readonly Plan[];
}

const nodesIn = (plan: Plan): readonly Plan[] => [plan, ...(plan.Plans ?? []).flatMap(nodesIn)];

const watched = async (isAsked = (text: string) => text.includes('SELECT')) => {
	const { client } = await run(postgres.emptyDatabase);
	const context = await run(Layer.build(client));
	const sql = await run(Effect.provide(SqlClient, context));
	const plans: Plan[] = [];
	const explained = <A, E>(ask: Effect.Effect<A, E>) =>
		Effect.provideService(ask, CurrentTransformer, (statement, sql) =>
			Effect.gen(function* () {
				const [text, values] = statement.compile();
				if (isAsked(text) && !text.startsWith('EXPLAIN')) {
					const [found] = yield* Effect.orDie(
						sql.unsafe<{ readonly 'QUERY PLAN': ReadonlyArray<{ readonly Plan: Plan }> }>(
							`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${text}`,
							values
						)
					);
					if (found?.['QUERY PLAN'][0]) plans.push(found['QUERY PLAN'][0].Plan);
				}
				return statement;
			})
		);
	return { sql, plans, explained, store: tablesAlone(Layer.succeed(SqlClient, sql)) };
};

test('a page in the middle of a long list reads its own rows only, by an index', async () => {
	const { sql, plans, explained, store } = await watched();
	const table = await openTable(store);
	const ROWS = 3000;
	await run(
		table.write(
			Array.from({ length: ROWS }, (_, index) => ({
				id: `${index}`,
				row: { id: `${index}`, name: `part ${index % 40}`, price: index % 3 ? index : null },
				stream: `Part/${index}`,
				seq: 1
			}))
		)
	);
	await run(sql`ANALYZE`);
	const TAKE = 25;
	for (const by of ['name', 'price'])
		for (const descending of [false, true]) {
			const cursor = by === 'name' ? 'part 20:1500' : '1501:1501';
			plans.length = 0;
			await run(explained(table.page(everything, { by, descending }, cursor, TAKE)));
			expect(plans).toHaveLength(2);
			const nodes = plans.flatMap(nodesIn);
			expect(nodes.map((node) => node['Node Type'])).not.toContain('Seq Scan');
			for (const node of nodes) {
				expect(node['Actual Rows']).toBeLessThanOrEqual(2 * (TAKE + 1));
				expect(node['Rows Removed by Filter'] ?? 0).toBeLessThanOrEqual(TAKE);
			}
		}
	plans.length = 0;
	expect(await run(explained(table.count(everything)))).toBe(ROWS);
	expect(plans[0]?.['Actual Rows']).toBe(1);
}, 30_000);

test('a page at any row of a long list is the same in memory and in Postgres', async () => {
	const { sql, store } = await watched();
	const [postgres, memory] = [await openTable(store), await openTable(RecordStore.layerMemory)];
	const [ROWS, TAKE] = [6040, 100];
	const rows = Array.from({ length: ROWS }, (_, index) => {
		const id = `${(index * 7919) % 100_003}`;
		const row = { id, name: `Part ${index % 700}`, price: index % 50 ? index % 900 : null };
		return { id, row, stream: `Part/${id}`, seq: 1 };
	});
	await Promise.all([postgres, memory].map((table) => run(table.write(rows))));
	await run(sql`ANALYZE`);
	const some = {
		where: { price: { gt: 100 } },
		search: { term: '1', fields: ['name'], refers: {} }
	} as const;
	for (const selection of [everything, some])
		for (const by of ['name', 'price'])
			for (const descending of [false, true]) {
				const read = async (after: After) => {
					const [stored, held] = await Promise.all(
						[postgres, memory].map((table) =>
							run(table.page(selection, { by, descending }, after, TAKE))
						)
					);
					expect(stored).toEqual(held);
					return stored!;
				};
				const count = await run(memory.count(selection));
				for (const at of [0, 1, 100, 5000, count - TAKE, count, count + 1000]) {
					const { entries, before } = await read(at);
					expect(entries).toHaveLength(Math.min(TAKE, Math.max(count - at, 0)));
					if (before === null) continue;
					const above = await read({ before });
					expect(above.entries).toEqual((await read(Math.max(at - TAKE, 0))).entries.slice(0, at));
				}
			}
	const pages = [await run(postgres.page(everything, BY_NAME, null, TAKE))];
	while (pages.length < 51)
		pages.push(await run(postgres.page(everything, BY_NAME, pages.at(-1)!.next, TAKE)));
	const there = await run(postgres.page(everything, BY_NAME, 5000, TAKE));
	expect(there.entries).toEqual(pages.at(-1)?.entries);
	expect(there.next).toBe(pages.at(-1)?.next);
}, 60_000);

test.each([
	['a text', Schema.String, (index: number) => `S-${index}`],
	['a whole number', Schema.Int, (index: number) => index],
	['a text that may be missing', Schema.NullOr(Schema.String), (index: number) => `S-${index}`]
] as const)(
	'the records of 500 rows of a file come from an index by %s',
	async (_, sku, skuOf) => {
		const { sql, plans, explained, store } = await watched();
		const Stored = Schema.Struct({ ...Part.fields, sku });
		const table = await openTable(store, { name: 'Stored', schema: Stored, by: 'sku' });
		const [ROWS, ASKED] = [10_000, 500];
		await run(
			table.write(
				Array.from({ length: ROWS }, (_, index) => {
					const id = `${index}`;
					const name = `part ${index} ${'of a long name '.repeat(20)}`;
					const row = { id, name, price: index, sku: skuOf(index) as never };
					return { id, row, stream: `Stored/${index}`, seq: 1 };
				})
			)
		);
		await run(sql`ANALYZE`);
		const keys = Array.from({ length: ASKED }, (_, index) => skuOf(index * 21)) as never[];
		plans.length = 0;
		const found = await run(explained(table.all({ where: { AND: [{ sku: { in: keys } }] } })));
		const there = keys.filter((_, index) => index * 21 < ROWS);
		expect(found).toHaveLength(there.length);
		const nodes = plans.flatMap(nodesIn);
		expect(nodes.map((node) => node['Node Type'])).not.toContain('Seq Scan');
		for (const node of nodes) expect(node['Actual Rows']).toBeLessThanOrEqual(there.length);
	},
	30_000
);

test('the rows that refer to one record come from an index, and no other row is read', async () => {
	const { sql, plans, explained, store } = await watched();
	const Shelf = Schema.Struct({ id: Schema.String, name: Schema.String });
	const shelfId = Schema.String.pipe(refersTo(() => Shelf));
	const Stored = Schema.Struct({ ...Part.fields, shelfId });
	const table = await openTable(store, { name: 'Stored', schema: Stored });
	const [SHELVES, ON_SHELF, TAKE] = [30, 100, 5];
	await run(
		table.write(
			Array.from({ length: SHELVES * ON_SHELF }, (_, index) => {
				const id = `${index}`;
				const row = { id, name: `part ${index % 40}`, price: index, shelfId: `${index % SHELVES}` };
				return { id, row, stream: `Stored/${index}`, seq: 1 };
			})
		)
	);
	await run(sql`ANALYZE`);
	const onShelf = { where: { AND: [{ shelfId: '7' }] } };
	const most = (among: readonly Plan[]) =>
		Math.max(
			...among
				.flatMap(nodesIn)
				.map((node) => node['Actual Rows'] + (node['Rows Removed by Filter'] ?? 0))
		);
	for (const descending of [false, true]) {
		plans.length = 0;
		const { entries } = await run(
			explained(table.page(onShelf, { by: 'name', descending }, null, TAKE))
		);
		expect(entries.map((entry) => entry.shelfId)).toEqual(Array(TAKE).fill('7'));
		expect(most(plans)).toBeLessThanOrEqual(TAKE + 1);
	}
	plans.length = 0;
	expect(await run(explained(table.count(onShelf)))).toBe(ON_SHELF);
	expect(most(plans)).toBeLessThanOrEqual(ON_SHELF);
}, 30_000);

test.each([
	['one value', { name: 'part 7' }, 1],
	['two values together', { price: 7, shelfId: '7' }, 10]
])(
	'the rows that share %s come from an index, and no other row is read',
	async (_, alike, many) => {
		const { sql, plans, explained, store } = await watched();
		const Shelf = Schema.Struct({ id: Schema.String, name: Schema.String });
		const shelfId = Schema.String.pipe(refersTo(() => Shelf));
		const Stored = Schema.Struct({ ...Part.fields, shelfId });
		const unique = [['name'], ['price', 'shelfId']];
		const table = await openTable(store, { name: 'Stored', schema: Stored, unique });
		await run(
			table.write(
				Array.from({ length: 3000 }, (_, index) => {
					const id = `${index}`;
					const row = { id, name: `part ${id}`, price: index % 100, shelfId: `${index % 30}` };
					return { id, row, stream: `Stored/${id}`, seq: 1 };
				})
			)
		);
		await run(sql`ANALYZE`);
		expect(await run(explained(table.all({ where: {}, alike })))).toHaveLength(many);
		const read = plans
			.flatMap(nodesIn)
			.map((node) => node['Actual Rows'] + (node['Rows Removed by Filter'] ?? 0));
		expect(Math.max(...read)).toBe(many);
	},
	30_000
);

test('the rows of one week come from an index, and no row that ended before it is read', async () => {
	const { sql, plans, explained, store } = await watched();
	const time = Schema.Int.annotate({ admin: { kind: 'dateTime' } });
	const Stay = Schema.Struct({ id: Schema.String, start: time, end: time });
	const table = await openTable(store, {
		name: 'Stay',
		schema: Stay,
		search: [],
		filters: ['start', 'end'],
		sorts: ['end']
	});
	const [ROWS, FROM, TO] = [3000, 2000, 2020];
	await run(
		table.write(
			Array.from({ length: ROWS }, (_, start) => ({
				id: `${start}`,
				row: { id: `${start}`, start, end: start + 2 },
				stream: `Stay/${start}`,
				seq: 1
			}))
		)
	);
	await run(sql`ANALYZE`);
	const week = { where: { start: { lte: TO - 1 }, end: { gte: FROM + 1 } } };
	const { entries, next } = await run(
		explained(table.page(week, { by: 'end', descending: false }, null, 10))
	);
	expect(entries.map(({ start }) => start)).toEqual(
		Array.from({ length: 10 }, (_, index) => FROM - 1 + index)
	);
	await run(explained(table.page(week, { by: 'end', descending: false }, next, 10)));
	const nodes = plans.flatMap(nodesIn);
	expect(nodes.map((node) => node['Node Type'])).not.toContain('Seq Scan');
	for (const node of nodes) expect(node['Rows Removed by Filter'] ?? 0).toBeLessThanOrEqual(10);
}, 30_000);

test('the lines of a deleted record come from an index, and a plan or a part compares no line with each deletion', async () => {
	const { sql, plans, explained, store } = await watched((text) =>
		/^(UPDATE|SELECT).*_(run_lines|deletions)\b/su.test(text)
	);
	const { runs, table: open } = Context.get(await run(Layer.build(store)), RecordStore);
	const of = { aggregate: 'Part', resource: 'Parts' };
	await run((await run(open({ ...shape, of }))).all(everything));
	const [LINES, DELETIONS] = [8000, 3000];
	const named = (kind: string) => sql(`${PRODUCT_NAME}_${kind}`);
	await run(runs.enter('r', { person: 'ada', resource: 'Parts', action: 'Import', chosen: null }));
	await run(runs.reads('r', 'Parts'));
	await run(sql`INSERT INTO ${named('deletions')} (aggregate, id, person, due)
		SELECT 'Part', 'gone-' || n, 'ada', NULL FROM generate_series(1, ${DELETIONS}::int) AS n`);
	await run(sql.unsafe('ANALYZE'));
	const readBy = async (ask: Effect.Effect<unknown>) => {
		plans.length = 0;
		await run(explained(ask));
		expect(plans.length).toBeGreaterThan(0);
		const rowsIn = (node: Plan) =>
			node['Actual Loops'] *
			(node['Actual Rows'] +
				(node['Rows Removed by Filter'] ?? 0) +
				(node['Rows Removed by Join Filter'] ?? 0));
		const pagesIn = (node: Plan) => node['Shared Hit Blocks'] + node['Shared Read Blocks'];
		return Math.max(...plans.flatMap(nodesIn).flatMap((node) => [rowsIn(node), pagesIn(node)]));
	};
	await run(runs.enter('many', { person: 'ada', resource: 'Parts', action: 'Pay', chosen: 9 }));
	await run(runs.reads('many', 'Parts'));
	const lines = Array.from({ length: LINES }, (_, index) => ({
		id: `part-${index}`,
		input: '{}',
		settled: null
	}));
	expect(await readBy(runs.plan('many', lines))).toBeLessThan(4 * LINES);
	await run(sql`INSERT INTO ${named('run_lines')} (run, at, line, id, met, input, cells)
		SELECT 'r', n, n, 'new-' || n, ARRAY['met-' || n], '{}', '[]' FROM generate_series(1, ${LINES}::int) AS n`);
	await run(sql.unsafe('ANALYZE'));
	expect(await readBy(runs.erase('Parts', ['met-7']))).toBeLessThan(100);
	const part = Array.from({ length: 500 }, (_, index) => ({
		at: LINES + 1 + index,
		line: LINES + 1 + index,
		id: `late-${index}`,
		revision: null,
		met: [],
		key: null,
		input: '{}',
		cells: '[]',
		settled: null
	}));
	expect(await readBy(runs.take('r', part))).toBeLessThan(2 * DELETIONS);
});

test('a row whose write began before the deletion goes with it', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const context = await run(Layer.build(client));
	const sql = Context.get(context, SqlClient);
	const store = await run(Layer.build(tablesAlone(Layer.succeedContext(context))));
	const { deletions, table: open } = Context.get(store, RecordStore);
	const of = { aggregate: 'Part', resource: 'Parts' };
	const table = await run(open({ ...shape, of }));
	expect(await run(table.count(everything))).toBe(0);
	const waiting = sql<{ readonly count: number }>`SELECT count(*)::int AS count FROM pg_locks
		WHERE NOT granted AND pid IN (SELECT pid FROM pg_locks WHERE relation = '"Parts"'::regclass)`;
	const ids = sql<{ readonly id: string }>`SELECT id FROM "Parts"`;
	const left = await run(
		Effect.gen(function* () {
			const release = yield* Deferred.make<void>();
			const holding = yield* Effect.forkScoped(
				sql.withTransaction(
					sql`INSERT INTO "Parts" (id, seen) VALUES ('a', '{}')`.pipe(
						Effect.andThen(Deferred.await(release)),
						Effect.andThen(Effect.fail('rolled back'))
					)
				)
			);
			yield* Effect.sleep('200 millis');
			const writing = yield* Effect.forkScoped(table.write([write(1, 1)]));
			yield* Effect.repeat(waiting, { until: ([found]) => found?.count === 1 });
			yield* deletions.begin('Part', { id: 'a', by: 'ada', at: 1 });
			const forgetting = yield* Effect.forkScoped(deletions.forget('Part', ['a']));
			yield* Effect.sleep('500 millis');
			yield* Deferred.succeed(release, undefined);
			yield* Effect.exit(Fiber.join(holding));
			yield* Fiber.join(writing);
			yield* Fiber.join(forgetting);
			return yield* ids;
		})
	);
	expect(left).toEqual([]);
});

const untilBlocked = (sql: SqlClient, connections: number) =>
	Effect.repeat(
		sql<{ readonly count: number }>`SELECT count(*)::int AS count FROM pg_stat_activity
			WHERE wait_event_type = 'Lock'`,
		{ until: ([found]) => found?.count === connections }
	);

const openStore = Effect.gen(function* () {
	const { client } = yield* postgres.emptyDatabase;
	const context = yield* Layer.build(client);
	const sql = Context.get(context, SqlClient);
	const store = yield* Layer.build(tablesAlone(Layer.succeedContext(context)));
	return { sql, ...Context.get(store, RecordStore) };
});

const holdWith = Effect.fnUntraced(function* (
	sql: SqlClient,
	statement: Effect.Effect<unknown, unknown>
) {
	const [held, release] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
	const holding = yield* Effect.forkScoped(
		sql.withTransaction(
			statement.pipe(
				Effect.andThen(Deferred.succeed(held, undefined)),
				Effect.andThen(Deferred.await(release))
			)
		)
	);
	yield* Deferred.await(held);
	return Effect.andThen(Deferred.succeed(release, undefined), Fiber.join(holding));
});

test('a deletion waits for a VACUUM, and a save beside it goes on', () =>
	run(
		Effect.gen(function* () {
			const { sql, deletions, table: open } = yield* openStore;
			const of = { aggregate: 'Part', resource: 'Parts' };
			const table = yield* open({ ...shape, of });
			yield* table.write([write(1, 1)]);
			const asVacuum = sql`LOCK TABLE "Parts" IN SHARE UPDATE EXCLUSIVE MODE`;
			const endVacuum = yield* holdWith(sql, asVacuum);
			yield* deletions.begin('Part', { id: 'a', by: 'ada', at: 1 });
			const forgetting = yield* Effect.forkScoped(deletions.forget('Part', ['a']));
			yield* untilBlocked(sql, 1);
			const bolt = { id: 'b', row: { id: 'b', name: 'bolt', price: 2 }, stream: 'Part/b', seq: 1 };
			yield* table.write([bolt]).pipe(Effect.timeout('3 seconds'));
			expect(yield* table.count(everything)).toBe(2);
			expect(forgetting.pollUnsafe()).toBeUndefined();
			yield* endVacuum;
			yield* Fiber.join(forgetting);
			expect(yield* table.all(everything)).toEqual([bolt.row]);
		})
	));

const Stock = Schema.Struct({ ...Part.fields, note: Schema.String, archived: Schema.Boolean });
const stocked = { name: 'Stock', schema: Stock };
const inStock = { where: { archived: false } };
const stock = (count: number) =>
	Array.from({ length: count }, (_, index) => {
		const id = `${index}`;
		const note = 'a long note '.repeat(25);
		const row = { id, name: `part ${index}`, price: index, note, archived: index % 50 === 0 };
		return { id, row, stream: `Stock/${id}`, seq: 1 };
	});

test('a count without the archived records reads an index and none of the rows', async () => {
	const { sql, plans, explained, store } = await watched();
	const table = await openTable(store, stocked);
	await run(table.write(stock(3000)));
	await run(sql`VACUUM (ANALYZE) "Stock"`);
	plans.length = 0;
	expect(await run(explained(table.count(inStock)))).toBe(2940);
	const [{ pages } = { pages: 0 }] = await run(
		sql<{ readonly pages: number }>`SELECT relpages AS pages FROM pg_class
			WHERE oid = to_regclass('"Stock"')`
	);
	const [plan] = plans;
	expect(plan!['Shared Hit Blocks'] + plan!['Shared Read Blocks']).toBeLessThan(pages / 3);
}, 30_000);

const olderStock = async () => {
	const { client } = await run(postgres.emptyDatabase);
	const sql = await run(Effect.provide(SqlClient, await run(Layer.build(client))));
	const indexes = Effect.map(
		sql<{ readonly name: string; readonly made: string }>`
			SELECT indexname AS name, indexdef AS made FROM pg_indexes
			WHERE schemaname = current_schema() AND tablename = 'Stock'`,
		(found) => found.filter(({ made }) => made.includes('btree ("order.name"'))
	);
	const kinds = Effect.map(indexes, (found) =>
		found.map(({ made }) => (made.includes('value.archived') ? 'new' : 'old')).sort()
	);
	const table = await openTable(tablesAlone(client), stocked);
	await run(table.write(stock(100)));
	for (const { name } of await run(indexes)) await run(sql`DROP INDEX ${sql(name)}`);
	await run(
		sql`CREATE INDEX "515855080 Stock name" ON "Stock" ("order.name", id) WHERE "row" IS NOT NULL`
	);
	expect(await run(kinds)).toEqual(['old']);
	const start = Effect.gen(function* () {
		const context = yield* Layer.build(tablesAlone(Layer.fresh(client)));
		const opened = yield* Context.get(context, RecordStore).table({
			...shape,
			...stocked
		} as unknown as TableShape<typeof Stock>);
		return yield* opened.count(inStock);
	});
	return { sql, client, kinds, start };
};

test('two servers that start at once on an older table both answer, and the new index alone is left', async () => {
	const { kinds, start } = await olderStock();
	expect(await run(Effect.all([start, start], { concurrency: 2 }))).toEqual([98, 98]);
	expect(await run(kinds)).toEqual(['new']);
});

const openAsking = async (store: Layer.Layer<RecordStore, unknown>) => {
	const records = Context.get(await run(Layer.build(store)), RecordStore);
	const open = <S extends RecordSchema>(of: Partial<TableShape<S>>) =>
		run(records.table({ ...shape, ...of } as unknown as TableShape<S>));
	const table = await open<typeof Stock>({ ...stocked, asks: true });
	await open<typeof Part>({});
	const unused = {
		where: {},
		asked: [
			{ where: { used: false }, has: { used: { table: 'Parts', through: 'name', where: {} } } }
		]
	} as unknown as Selection<typeof Stock.Type>;
	const named = {
		where: {},
		search: {
			term: 'bolt',
			fields: [],
			refers: { name: { table: 'Parts', where: {}, fields: ['name'] } }
		}
	} as unknown as Selection<typeof Stock.Type>;
	return { table, unused, named };
};

test('a refused cursor as the first question over other records leaves the table in place', async () => {
	const { client } = await run(postgres.emptyDatabase);
	const { table, unused } = await openAsking(tablesAlone(client));
	const refused = await run(Effect.flip(table.page(unused, BY_NAME, 'no cursor', 5)));
	expect(refused).toMatchObject({ _tag: 'CursorRefused' });
	expect(await run(table.count(unused))).toBe(0);
	await run(table.write(stock(3)));
	expect(await run(table.count(unused))).toBe(3);
});

test.each(['unused', 'named'] as const)(
	'a question over other records, %s, is planned by itself and without JIT, and leaves the connection as it was',
	async (asked) => {
		const { client } = await run(postgres.emptyDatabase);
		const one = PgClient.layer({ url: postgres.url, maxConnections: 1 });
		const sql = await run(Effect.provide(SqlClient, await run(Layer.build(one))));
		const [here] = await run(
			Effect.flatMap(
				Effect.map(Layer.build(client), (context) => Context.get(context, SqlClient)),
				(sql) => sql<{ readonly at: string }>`SELECT current_schema() AS at`
			)
		);
		await run(sql`SELECT set_config('search_path', ${here!.at}, false)`);
		const { table, ...questions } = await openAsking(tablesAlone(Layer.succeed(SqlClient, sql)));
		const settings = `SELECT current_setting('jit') AS jit, current_setting('plan_cache_mode') AS plans`;
		const before = await run(sql.unsafe(settings));
		const during: unknown[] = [];
		const counted = Effect.provideService(
			table.count(questions[asked]),
			CurrentTransformer,
			(statement, sql) =>
				Effect.gen(function* () {
					if (/count\(/iu.test(statement.compile()[0]))
						during.push(...(yield* Effect.orDie(sql.unsafe(settings))));
					return statement;
				})
		);
		expect(await run(counted)).toBe(0);
		expect(during).toEqual([{ jit: 'off', plans: 'force_custom_plan' }]);
		expect(await run(sql.unsafe(settings))).toEqual(before);
		expect(before).toEqual([{ jit: 'on', plans: 'auto' }]);
	}
);

test('lists over other records that come while a save opens an older table all answer', async () => {
	const { sql } = await olderStock();
	const [here] = await run(sql<{ readonly at: string }>`SELECT current_schema() AS at`);
	const few = PgClient.layer({
		url: postgres.url,
		startupParameters: { search_path: here!.at },
		maxConnections: 2
	});
	const { table, unused } = await openAsking(tablesAlone(few));
	const answered = await run(
		Effect.gen(function* () {
			const locked = yield* Deferred.make<void>();
			const free = yield* Deferred.make<void>();
			const holder = sql.withTransaction(
				Effect.gen(function* () {
					yield* sql`SELECT pg_advisory_xact_lock(hashtextextended('"Stock"', 0))`;
					yield* Deferred.succeed(locked, undefined);
					yield* Deferred.await(free);
				})
			);
			yield* Effect.forkScoped(holder);
			yield* Deferred.await(locked);
			const save = yield* Effect.forkScoped(table.write(stock(100)));
			yield* Effect.sleep('200 millis');
			const lists = Array.from({ length: 4 }, () => table.count(unused));
			const counts = yield* Effect.forkScoped(Effect.all(lists, { concurrency: 'unbounded' }));
			yield* Effect.sleep('300 millis');
			yield* Deferred.succeed(free, undefined);
			yield* Fiber.join(save);
			return yield* Fiber.join(counts);
		}).pipe(Effect.timeout('5 seconds'))
	);
	expect(answered).toEqual([100, 100, 100, 100]);
});

test('a list whose filters begin to ask other records gets an index for it, and loses it with the last one', async () => {
	const { sql, client } = await olderStock();
	const besideOf = async (asks: boolean) => {
		const table = await openTable(tablesAlone(Layer.fresh(client)), { ...stocked, asks });
		expect(await run(table.count(inStock))).toBe(98);
		const found = await run(
			sql<{ readonly made: string }>`SELECT indexdef AS made FROM pg_indexes
				WHERE schemaname = current_schema() AND indexdef LIKE '%btree ("order.name"%'`
		);
		return found.map(({ made }) => /INCLUDE \(([^)]*)\)/u.exec(made)?.[1]);
	};
	expect(await besideOf(false)).toEqual(['"value.archived"']);
	expect(await besideOf(true)).toEqual(['"value.archived", "value.id"']);
	expect(await besideOf(false)).toEqual(['"value.archived"']);
});

test('a first start leaves the index of another deployment whose schema stands behind its own', async () => {
	const { sql, kinds } = await olderStock();
	const { client } = await run(postgres.emptyDatabase);
	const own = await run(Effect.provide(SqlClient, await run(Layer.build(client))));
	const schemas = await Promise.all(
		[own, sql].map((each) => run(each<{ readonly at: string }>`SELECT current_schema() AS at`))
	);
	const search_path = schemas.map(([found]) => found!.at).join(',');
	const both = PgClient.layer({ url: postgres.url, startupParameters: { search_path } });
	const table = await openTable(tablesAlone(both), stocked);
	expect(await run(table.count(inStock))).toBe(0);
	expect(await run(kinds)).toEqual(['old']);
});

test('a list that changes its first sort, and changes it back, has one index for each sort', async () => {
	const { sql, client } = await olderStock();
	const besideOf = async (sorts: readonly string[]) => {
		const table = await openTable(tablesAlone(Layer.fresh(client)), { ...stocked, sorts });
		expect(await run(table.count(inStock))).toBe(98);
		const found = await run(
			sql<{ readonly made: string }>`SELECT indexdef AS made FROM pg_indexes
				WHERE schemaname = current_schema() AND indexdef LIKE '%btree ("order.%'`
		);
		return found
			.map(({ made }) => made.replace(/^.*btree \("order\.(\w+)".*?\)(.*) WHERE.*$/su, '$1$2'))
			.sort();
	};
	const wide = ' INCLUDE ("value.archived")';
	expect(await besideOf(['name', 'price'])).toEqual([`name${wide}`, 'price']);
	expect(await besideOf(['price', 'name'])).toEqual(['name', `price${wide}`]);
	expect(await besideOf(['name', 'price'])).toEqual([`name${wide}`, 'price']);
});

test('a start that ends before its index stands leaves the old one, and the next start makes up for it', async () => {
	const { sql, kinds, start } = await olderStock();
	await run(
		Effect.gen(function* () {
			const save = sql`LOCK TABLE "Stock" IN ROW EXCLUSIVE MODE`;
			const endSave = yield* holdWith(sql, save);
			const starting = yield* Effect.forkScoped(start);
			yield* untilBlocked(sql, 1);
			yield* Fiber.interrupt(starting);
			yield* endSave;
		})
	);
	expect(await run(kinds)).toEqual(['old']);
	expect(await run(start)).toBe(98);
	expect(await run(kinds)).toEqual(['new']);
});

test('a start answers beside a long read, and the next one takes the old index away', async () => {
	const { sql, kinds, start } = await olderStock();
	await run(
		Effect.gen(function* () {
			const endRead = yield* holdWith(sql, sql`SELECT count(*) FROM "Stock"`);
			expect(yield* start.pipe(Effect.timeout('5 seconds'))).toBe(98);
			expect(yield* kinds).toEqual(['new', 'old']);
			yield* endRead;
		})
	);
	expect(await run(start)).toBe(98);
	expect(await run(kinds)).toEqual(['new']);
});

test('200 deletions, 4 at once, end beside 10 runs that read the resource', () =>
	run(
		Effect.gen(function* () {
			const { runs } = yield* openStore;
			const ids = Array.from({ length: 200 }, (_, at) => `part-${at}`);
			const started = { person: 'ada', resource: 'Parts', action: 'Archive', chosen: 200 };
			const [chosen, choosing] = ['chosen', 'choosing'].map((name) =>
				Array.from({ length: 5 }, (_, at) => `${name}-${at}`)
			) as [string[], string[]];
			for (const name of [...chosen, ...choosing]) {
				yield* runs.enter(name, started);
				yield* runs.reads(name, 'Parts');
			}
			for (const name of chosen)
				yield* runs.plan(
					name,
					ids.map((id) => ({ id, input: id, settled: null }))
				);
			yield* Effect.forEach(
				ids,
				(id) => Effect.andThen(runs.erase('Parts', [id]), runs.erased('Parts')),
				{ concurrency: 4 }
			);
			for (const name of chosen) expect(yield* runs.left(name)).toMatchObject({ count: 0 });
		})
	));

test.each(['end', 'forget'] as const)(
	'a deletion that begins while a server is at the %s of a run waits for it',
	(step) =>
		run(
			Effect.gen(function* () {
				const { sql, runs } = yield* openStore;
				const ids = ['a', 'b'];
				yield* runs.enter('r', { person: 'ada', resource: 'Parts', action: 'Archive', chosen: 2 });
				yield* runs.reads('r', 'Parts');
				yield* runs.plan(
					'r',
					ids.map((id) => ({ id, input: id, settled: null }))
				);
				const lines = sql(`${PRODUCT_NAME}_run_lines`);
				const letGo = yield* holdWith(sql, sql`SELECT 1 FROM ${lines} WHERE id = 'b' FOR UPDATE`);
				const stepping = yield* Effect.forkScoped(
					step === 'end' ? runs.end('r', { how: 'canceled', reason: null }) : runs.forget('r')
				);
				yield* untilBlocked(sql, 1);
				const erasing = yield* Effect.forkScoped(runs.erase('Parts', ['a']));
				yield* untilBlocked(sql, 2);
				yield* letGo;
				yield* Fiber.join(stepping);
				yield* Fiber.join(erasing);
				const left = [
					{ id: null, settled: { outcome: 'gone', reason: null } },
					{ id: 'b', settled: null }
				];
				expect(yield* runs.leftOut('r')).toEqual(step === 'end' ? left : []);
			})
		)
);

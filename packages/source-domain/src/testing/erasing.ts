import { TABLE } from '@alchemy.run/effect-cluster/ObjectHost';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { expect } from 'vitest';
import { DELETIONS_NAME } from '../postgres-deletions.ts';
import { RecordStore } from '../store.ts';
import type { Ending } from './ending.ts';
import { oneProcessWith, type Seams } from './one-process.ts';
import { rowsAt, type startPostgres, tablesIn } from './postgres.ts';
import { openShop, SECRET, type OpenShop, type Release } from './shop.ts';

type Step = 'look' | 'begin' | 'dropNotices' | 'forgetRows' | 'emptyLines';
type Postgres = Effect.Success<typeof startPostgres>;
export interface Serving extends Release {
	readonly clock?: Clock.Clock;
	readonly ending?: Ending;
	readonly hold?: Seams['hold'];
	readonly heard?: string[];
	readonly onRunner?: boolean;
	readonly before?: (step: Step, aggregate?: string) => Effect.Effect<void>;
	readonly fillsTables?: boolean;
}

const steppedBy = (before: NonNullable<Serving['before']>, fillsTables: boolean) => {
	const each = <Rows extends object>(
		rows: Rows,
		names: Readonly<Partial<Record<string, Step>>>,
		aggregate?: string
	) =>
		new Proxy(rows, {
			get: (_, method: string) => {
				const call = rows[method as keyof Rows] as (...args: unknown[]) => Effect.Effect<unknown>;
				const step = names[method];
				return step
					? (...args: unknown[]) =>
							Effect.andThen(
								before(step, aggregate),
								Effect.suspend(() => call(...args))
							)
					: call;
			}
		});
	return Layer.effect(
		RecordStore,
		Effect.map(
			RecordStore,
			({ table, counts, runs, deletions, here, notices, secretKeys, eventsInMemory, journalOf }) =>
				RecordStore.of({
					table: (shape) =>
						Effect.map(table(shape), (opened) =>
							fillsTables ? opened : { ...opened, write: () => Effect.never }
						),
					runs: each(runs, { erase: 'emptyLines' }),
					deletions: each(deletions, { begin: 'begin', forget: 'forgetRows' }),
					here,
					secretKeys,
					counts,
					eventsInMemory,
					journalOf: (aggregate) =>
						Effect.map(
							journalOf(aggregate),
							(journal) =>
								journal && each(journal, { page: 'look', since: 'look' }, aggregate.aggregateName)
						),
					notices: each(notices, { dropFor: 'dropNotices' })
				})
		)
	);
};

const SOON = 10_000;

export const openPlaces = Effect.fn(function* ({ emptyDatabase }: Postgres) {
	const { client } = yield* emptyDatabase;
	const context = yield* Layer.build(client);
	const database: typeof client = Layer.succeedContext(context);
	const sql = Context.get(context, SqlClient);
	const tables = Effect.map(
		sql<{ readonly name: string }>`SELECT tablename AS name FROM pg_tables
			WHERE schemaname = current_schema() ORDER BY 1`,
		(found) => found.map(({ name }) => name)
	);
	const placesOf = (text: string) =>
		Effect.gen(function* () {
			const found = yield* Effect.forEach(yield* tables, (name) =>
				name === TABLE
					? sql<{ readonly place: string }>`
						SELECT object || ' ' || key AS place FROM ${sql(TABLE)}
						WHERE strpos(object || key || value, ${text}) > 0`
					: sql<{ readonly place: string }>`
						SELECT ${`table ${name}`} AS place FROM ${sql.literal(`"${name}"`)} held
						WHERE strpos(held::text, ${text}) > 0`
			);
			return found
				.flat()
				.map(({ place }) => place)
				.toSorted();
		}).pipe(Effect.orDie);
	const idsOf = (rows: Effect.Effect<ReadonlyArray<{ readonly id: string }>, unknown>) =>
		rows.pipe(
			Effect.map((found) => found.map(({ id }) => id)),
			Effect.orElseSucceed((): readonly string[] => [])
		);
	const idsIn = (resource: string, version?: number) => idsOf(rowsAt(sql, resource, version));
	const deletedIds = idsOf(
		sql<{ readonly id: string }>`SELECT id FROM ${sql(DELETIONS_NAME)} ORDER BY id`
	);
	const underway = (dueBefore?: number) =>
		sql<{ readonly place: string }>`
			SELECT object || ' ' || key AS place FROM ${sql(TABLE)}
			WHERE starts_with(key, 'cb:')
			AND ${dueBefore === undefined ? sql`TRUE` : sql`(value::json ->> 'due')::float8 < ${dueBefore}`}
			ORDER BY 1`.pipe(
			Effect.map((found) => found.map(({ place }) => place)),
			Effect.orDie
		);
	const quiet = (patience?: `${number} seconds`) =>
		eventually(underway(), (places) => places.length === 0, patience);
	const atRest = eventually(
		Effect.flatMap(Clock.currentTimeMillis, (now) => underway(now + SOON)),
		(places) => places.length === 0
	);
	const resting = Effect.map(
		sql`SELECT 1 FROM cluster_messages
			WHERE payload::json ->> 'name' = 'kept' AND payload::json ->> 'workflowName' LIKE '%/PilasterRunWork'`,
		(found) => found.length
	);
	return { sql, database, tables, placesOf, idsIn, deletedIds, quiet, atRest, resting };
});

interface Hosting {
	readonly store: Layer.Layer<RecordStore, unknown>;
	readonly host: NonNullable<NonNullable<Parameters<typeof openShop>[0]>['host']>;
}

export const databaseForgettingRuns = <Options extends object, Shop, E>(
	open: (options: Options & Hosting) => Effect.Effect<Shop, E, Scope.Scope>
) =>
	Effect.fn(function* (postgres: Postgres) {
		const { sql, database, tables, placesOf, idsIn, deletedIds, quiet, atRest } =
			yield* openPlaces(postgres);
		const serve = Effect.fn(function* (
			{
				ending,
				hold,
				before = () => Effect.void,
				fillsTables = true,
				...release
			}: Omit<Serving, keyof Release> & Options = {} as Options
		) {
			const scope = yield* Scope.make();
			yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
			const plain = tablesIn(database);
			const stepped = Layer.provide(steppedBy(before, fillsTables), plain);
			const shop = yield* open({
				...(release as unknown as Options),
				store: ending ? Layer.provide(ending.layerStore, stepped) : stepped,
				host: oneProcessWith({ ...ending?.seams, ...(hold && { hold }) }).pipe(
					Layer.provide(database),
					Layer.orDie
				)
			}).pipe(Scope.provide(scope));
			return { ...shop, stop: Scope.close(scope, Exit.void) };
		});
		return {
			sql,
			database,
			tables,
			placesOf,
			places: placesOf(SECRET),
			idsIn,
			deletedIds,
			quiet,
			atRest,
			serve
		};
	});
export const openDatabase = databaseForgettingRuns<
	Release & Pick<Serving, 'clock' | 'heard' | 'onRunner'>,
	OpenShop,
	unknown
>(openShop as never);
export type Database = Effect.Success<ReturnType<typeof openDatabase>>;

export const eventually = <A, E, R>(
	ask: Effect.Effect<A, E, R>,
	isThere: (found: A) => boolean,
	patience: `${number} seconds` = '30 seconds'
) =>
	ask.pipe(
		Effect.repeat({ until: isThere, schedule: Schedule.spaced('50 millis') }),
		Effect.timeout(patience)
	);

export const LISTING = {
	search: '',
	filters: {},
	sort: { by: 'id', descending: false },
	take: 25,
	after: null
} as const;

type Client = OpenShop['ada'];
export const keepCustomer = Effect.fn(function* (client: Client, id: string, hidden = false) {
	const note = `Lives in ${SECRET}`;
	yield* client.CreateCustomer({ id, name: `${SECRET} one`, note, hidden });
	yield* client.UpdateCustomer({ id, revision: 1, changes: { name: `${SECRET} ${id}` } });
	const { commits } = yield* client.ArchiveCustomer({ id });
	yield* client.CustomerDetails({ id }, { atLeast: commits });
	yield* client.CustomerPage(LISTING, { atLeast: commits });
});

export const progressOf = (client: Client, id: string) =>
	Effect.map(client.CustomerDetails({ id }), (found) => found?.deletion?.state);
export const isFinished = (client: Client, id: string, patience?: `${number} seconds`) =>
	eventually(progressOf(client, id), (state) => state === 'finished', patience);

export const leaveUnfinished = Effect.fn(function* ({ serve, quiet }: Database, id: string) {
	const withoutPolicy = yield* serve({ erases: false, onRunner: true });
	yield* keepCustomer(withoutPolicy.ada, id);
	yield* withoutPolicy.ada.DeleteCustomer({ id });
	yield* quiet();
	expect(yield* progressOf(withoutPolicy.ada, id)).toBe('running');
	yield* withoutPolicy.stop;
});

export const lateLines = Effect.fnUntraced(function* ({ here }: Pick<OpenShop, 'here'>) {
	const { runs } = yield* here(RecordStore);
	const started = { person: 'ada', resource: 'Customers', action: 'ArchiveCustomer', chosen: 2 };
	yield* runs.enter('late', started);
	yield* runs.reads('late', 'Customers');
	const input = JSON.stringify({ note: SECRET });
	yield* runs.plan(
		'late',
		['mug', 'cap'].map((id) => ({ id, input, settled: null }))
	);
	expect(yield* runs.open('late', 9)).toMatchObject([{ id: 'cap', input }]);
	expect(yield* runs.leftOut('late')).toEqual(
		expect.arrayContaining([
			{ id: null, settled: { outcome: 'gone', reason: null } },
			{ id: 'cap', settled: null }
		])
	);
});

export const held = Effect.map(Deferred.make<void>(), (opened) => ({
	wait: Deferred.await(opened),
	open: Deferred.succeed(opened, undefined)
}));

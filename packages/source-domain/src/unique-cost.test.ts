import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { SqlClient } from 'effect/sql/SqlClient';
import { afterAll, beforeAll, test } from 'vitest';
import { openMembers } from './testing/members.ts';
import { oneProcessWith } from './testing/one-process.ts';
import { startPostgres } from './testing/postgres.ts';

const databases = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, databases));
}, 60_000);
afterAll(() => Effect.runPromise(Scope.close(databases, Exit.void)));

const ROWS = 100_000;
const TIMES = Number(process.env['ROUNDS'] ?? 150);
const BROUGHT = Number(process.env['BROUGHT'] ?? 100);
const middle = (times: readonly number[], at = 0.5) =>
	times.toSorted((a, b) => a - b)[Math.floor(times.length * at)]?.toFixed(1);

const opened = Effect.fnUntraced(function* (isUnique: boolean) {
	const { client, store } = yield* postgres.emptyDatabase;
	const serve = openMembers({
		isUnique,
		store,
		host: oneProcessWith({}).pipe(Layer.provide(client), Layer.orDie) as never
	});
	const sql = yield* Effect.provide(SqlClient, yield* Layer.build(client));
	const first = yield* serve;
	const { commits } = yield* first.ada.CreateMember({
		id: 'm0',
		name: 'M0',
		email: 'm0@club.test'
	});
	yield* first.ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
	const columns = yield* sql<{ readonly name: string }>`
		SELECT attname AS name FROM pg_attribute
		WHERE attrelid = to_regclass('"Members"') AND attnum > 0 AND NOT attisdropped ORDER BY attnum`;
	const names = columns.map(({ name }) => `"${name}"`).join();
	const made = columns
		.map(({ name }) =>
			name === 'row'
				? `replace(replace("row"::text, 'm0', 'm' || n), 'M0', 'M' || n)::json`
				: name === 'seen'
					? `"seen"`
					: /id$|name$|email$/u.test(name)
						? `replace(replace("${name}", 'm0', 'm' || n), 'M0', 'M' || n)`
						: `"${name}"`
		)
		.join();
	yield* sql`INSERT INTO "Members" (${sql.literal(names)})
		SELECT ${sql.literal(made)} FROM "Members", generate_series(1, ${ROWS}::int) n WHERE id = 'm0'`;
	yield* sql`ANALYZE "Members"`;
	return { ...first, sql };
});

const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.gen(function* () {
		const since = performance.now();
		yield* effect;
		return performance.now() - since;
	});

test.skipIf(!process.env['ROUNDS'])(
	'the time of a create and a change with 100,000 members',
	() =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const sides = [
						{ name: 'without', ...(yield* opened(false)) },
						{ name: 'with', ...(yield* opened(true)) }
					];
					const times = new Map<string, number[]>();
					const note = (key: string, time: number) =>
						times.set(key, [...(times.get(key) ?? []), time]);
					for (let round = 0; round < TIMES; round += 1)
						for (const { name, ada } of round % 2 ? sides : sides.toReversed()) {
							const id = `n${round}`;
							const create = ada.CreateMember({ id, name: id, email: `${id}@club.test` });
							const email = ada.UpdateMember({
								id,
								revision: 1,
								changes: { email: `z${id}@club.test` }
							});
							const other = ada.UpdateMember({ id, revision: 2, changes: { name: `z${id}` } });
							const isWarm = round >= 10;
							for (const [step, change] of [
								['create', create],
								['change email', email],
								['change name', other]
							] as const) {
								const time = yield* timed(Effect.orDie(change as Effect.Effect<unknown, unknown>));
								if (isWarm) note(`${step}, ${name}`, time);
							}
						}
					for (const [key, found] of [...times].toSorted())
						console.log(
							`${key}: middle ${middle(found)} ms, p95 ${middle(found, 0.95)} ms, n ${found.length}`
						);
					const [, { sql }] = sides as never as readonly [unknown, { readonly sql: SqlClient }];
					const found = yield* sql<{
						readonly name: string;
						readonly size: string;
						readonly def: string;
					}>`
					SELECT indexname AS name, pg_size_pretty(pg_relation_size(quote_ident(indexname)::regclass)) AS size, indexdef AS def
					FROM pg_indexes WHERE indexdef ILIKE '%normalize%' AND schemaname = current_schema()`;
					console.log('index', JSON.stringify(found));
					const definition = found[0]?.def ?? '';
					const probe = `SELECT "row" FROM "Members" WHERE "row" IS NOT NULL
					AND btrim(normalize("sort.email", NFC), U&' \\0009\\000A\\000B\\000C\\000D\\00A0\\FEFF') = 'm77777@club.test' ORDER BY id LIMIT 50`;
					const plan = sql`EXPLAIN (ANALYZE, TIMING OFF) ${sql.literal(probe)}`;
					console.log('plan', JSON.stringify(yield* plan));
					yield* sql`DROP INDEX ${sql.literal(`"${found[0]?.name}"`)}`;
					console.log('plan without the index', JSON.stringify(yield* plan));
					console.log(
						'making it',
						(yield* timed(sql`${sql.literal(definition)}`)).toFixed(0),
						'ms'
					);
				})
			)
		),
	180_000
);

test.skipIf(!process.env['ROUNDS'])(
	'the time of bringing members',
	() =>
		Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					for (const isUnique of [false, true, false, true]) {
						const { client, store } = yield* postgres.emptyDatabase;
						const { here, MemberRecord } = yield* openMembers({
							isUnique,
							store,
							host: oneProcessWith({}).pipe(Layer.provide(client), Layer.orDie) as never
						});
						const rows = Array.from({ length: BROUGHT }, (_, at) => ({
							id: `b${at}`,
							name: `B${at}`,
							email: `b${at}@club.test`,
							createdAt: at
						}));
						const time = yield* timed(here(MemberRecord.bring(rows, { commandId: 'move' })));
						console.log(`bringing ${BROUGHT}, unique ${isUnique}: ${time.toFixed(0)} ms`);
					}
				})
			) as Effect.Effect<void, unknown>
		),
	120_000
);

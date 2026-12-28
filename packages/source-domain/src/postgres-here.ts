import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type * as Scope from 'effect/Scope';
import type { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import { PRODUCT_NAME } from '#repo/core/internal';
import { MOST_TABS, type Editor, type HereRows } from './here-rows.ts';

const NAME = `${PRODUCT_NAME}_here`;
const CLEARED_AT_ONCE = 100;
export const CLEARED_EVERY = '150 seconds';

export interface PostgresHere extends HereRows {
	readonly clear: () => Effect.Effect<void>;
}

type Statements = {
	readonly [Name in keyof PostgresHere]: (
		...asked: Parameters<PostgresHere[Name]>
	) => Effect.Effect<Effect.Success<ReturnType<PostgresHere[Name]>>, SqlError>;
};

export const openHere = Effect.fnUntraced(function* (
	sql: SqlClient,
	scope: Scope.Scope
): Effect.fn.Return<Statements> {
	const here = sql(NAME);
	const made = yield* Effect.cachedWithTTL(
		sql.withTransaction(
			Effect.gen(function* () {
				yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${NAME}, 0))`;
				yield* sql`CREATE UNLOGGED TABLE IF NOT EXISTS ${here} (
					person text COLLATE "C",
					tab text COLLATE "C",
					name text NOT NULL,
					resource text COLLATE "C" NOT NULL,
					record text COLLATE "C" NOT NULL,
					until timestamptz NOT NULL,
					PRIMARY KEY (person, tab)
				)`;
				yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${NAME}_record`)} ON ${here} (resource, record)`;
				yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${NAME}_until`)} ON ${here} (until)`;
			})
		),
		(exit) => (exit._tag === 'Success' ? Duration.infinity : 0)
	);
	const whereMade = <A, E, R>(change: Effect.Effect<A, E, R>) =>
		Effect.flatMap(
			sql<{ made: boolean }>`SELECT to_regclass(${NAME}) IS NOT NULL AS made`,
			([found]) => (found?.made ? Effect.asSome(change) : Effect.succeedNone)
		);
	let isDue = false;
	const clearLater = Effect.suspend(() => {
		if (isDue) return Effect.void;
		isDue = true;
		return Effect.asVoid(Effect.forkIn(Effect.delay(clear, CLEARED_EVERY), scope));
	});
	const clear: Effect.Effect<void> = Effect.suspend(() => {
		isDue = false;
		return whereMade(
			sql`DELETE FROM ${here} WHERE (person, tab) IN (
				SELECT person, tab FROM ${here} WHERE until <= now() FOR UPDATE SKIP LOCKED
			)`
		);
	}).pipe(
		Effect.matchEffect({
			onSuccess: () => clearLater,
			onFailure: () => clearLater
		})
	);
	return {
		edit: ({ person, tab, name, resource, id }, seconds) =>
			Effect.gen(function* () {
				yield* made;
				yield* sql`INSERT INTO ${here} (person, tab, name, resource, record, until)
					VALUES (${person}, ${tab}, ${name}, ${resource}, ${id},
						now() + make_interval(secs => ${seconds}::float8))
					ON CONFLICT (person, tab) DO UPDATE SET name = excluded.name,
						resource = excluded.resource, record = excluded.record, until = excluded.until`;
				yield* clearLater;
				yield* sql`DELETE FROM ${here} WHERE (person, tab) IN (
					SELECT person, tab FROM ${here}
					WHERE (person, tab) <> (${person}, ${tab}) AND (until <= now() OR (person = ${person} AND tab IN (
						SELECT tab FROM ${here} WHERE person = ${person} AND tab <> ${tab}
						ORDER BY until DESC OFFSET ${MOST_TABS - 1}
					)))
					LIMIT ${CLEARED_AT_ONCE} FOR UPDATE SKIP LOCKED
				)`;
			}),
		editors: ({ resource, id }) =>
			Effect.map(
				whereMade(sql<Editor>`SELECT person, tab, name FROM ${here}
					WHERE resource = ${resource} AND record = ${id} AND until > now()`),
				Option.getOrElse(() => [])
			),
		leave: ({ person, tab, resource, id }) =>
			whereMade(sql`DELETE FROM ${here} WHERE person = ${person} AND tab = ${tab}
				AND resource = ${resource} AND record = ${id}`).pipe(Effect.asVoid),
		forget: (person) => Effect.asVoid(whereMade(sql`DELETE FROM ${here} WHERE person = ${person}`)),
		clear: () => clear
	};
});

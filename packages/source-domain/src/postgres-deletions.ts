import * as Effect from 'effect/Effect';
import * as Schedule from 'effect/Schedule';
import type { SqlClient } from 'effect/sql/SqlClient';
import { PRODUCT_NAME } from '#repo/core/internal';
import type { DeletedRow, DeletionRows, OfAggregate } from './deletion-rows.ts';
import { ENDED, LINK, SEQ_LENGTH, WHAT } from './past-rows.ts';
import { disordered, ordered, quoted, restored, storable } from './postgres-where.ts';

export const TABLES_NAME = `${PRODUCT_NAME}_tables`;
export const DELETIONS_NAME = `${PRODUCT_NAME}_deletions`;

export const enterTable = (sql: SqlClient, name: string, { aggregate, resource }: OfAggregate) =>
	sql`INSERT INTO ${sql(TABLES_NAME)} (name, aggregate, resource)
		VALUES (${name}, ${aggregate}, ${resource}) ON CONFLICT DO NOTHING`;

export const lacksColumn = (sql: SqlClient, table: string, column: string) =>
	Effect.map(
		sql`SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass(${table}) AND attname = ${column}`,
		(found) => found.length === 0
	);

interface Found {
	readonly id: string;
	readonly link: string | null;
}

export const openDeletions = Effect.fnUntraced(function* (sql: SqlClient) {
	const [tables, deletions] = [sql(TABLES_NAME), sql(DELETIONS_NAME)];
	const at = (millis: number | null) => sql`to_timestamp(${millis}::float8 / 1000)`;
	const done = (statement: Effect.Effect<unknown, unknown>) =>
		Effect.orDie(Effect.asVoid(statement));

	yield* sql.withTransaction(
		Effect.gen(function* () {
			yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${DELETIONS_NAME}, 0))`;
			yield* sql`CREATE TABLE IF NOT EXISTS ${tables} (
				name text, aggregate text NOT NULL, resource text NOT NULL,
				PRIMARY KEY (name, aggregate, resource)
			)`;
			yield* sql`CREATE TABLE IF NOT EXISTS ${deletions} (
				aggregate text, id text, person text NOT NULL, due timestamptz,
				emptied text[] NOT NULL DEFAULT '{}',
				PRIMARY KEY (aggregate, id)
			)`;
			if (yield* lacksColumn(sql, DELETIONS_NAME, 'emptied'))
				yield* sql`ALTER TABLE ${deletions} ADD COLUMN emptied text[] NOT NULL DEFAULT '{}'`;
		})
	);

	const standingOf = (aggregate: string) =>
		sql<{ readonly name: string }>`SELECT DISTINCT name FROM ${tables}
			WHERE aggregate = ${aggregate}`.pipe(
			Effect.flatMap((opened) =>
				Effect.filter(opened, ({ name }) =>
					Effect.map(
						sql<{ readonly stands: boolean }>`
							SELECT to_regclass(${quoted(name)}) IS NOT NULL AS stands`,
						([found]) => found?.stands === true
					)
				)
			),
			Effect.map((standing) => standing.map(({ name }) => name))
		);

	const rows: DeletionRows = {
		begin: (aggregate, deleted) =>
			done(sql`INSERT INTO ${deletions} (aggregate, id, person, due) VALUES
				(${aggregate}, ${storable(deleted.id)}, ${storable(deleted.by)}, ${at(deleted.at)})
				ON CONFLICT DO NOTHING`),
		finish: (aggregate, id) =>
			done(sql`UPDATE ${deletions} SET due = NULL
				WHERE aggregate = ${aggregate} AND id = ${storable(id)}`),
		due: (aggregate, before) =>
			sql<{ readonly id: string }>`SELECT id FROM ${deletions} WHERE aggregate = ${aggregate}
				AND ${before === undefined ? sql`due IS NOT NULL` : sql`due <= ${at(before)}`}
				ORDER BY due, id`.pipe(
				Effect.map((found) => found.map(({ id }) => restored(id))),
				Effect.orDie
			),
		among: (aggregate, ids) =>
			sql<DeletedRow>`SELECT id, person AS by FROM ${deletions} WHERE aggregate = ${aggregate}
				AND ${ids ? sql`id = ANY (${ids.map(storable)}::text[])` : sql`TRUE`}`.pipe(
				Effect.map((found) => found.map(({ id, by }) => ({ id: restored(id), by: restored(by) }))),
				Effect.orDie
			),
		resourcesOf: (aggregate) =>
			sql<{ readonly resource: string }>`SELECT DISTINCT resource FROM ${tables}
				WHERE aggregate = ${aggregate}`.pipe(
				Effect.map((found) => found.map(({ resource }) => resource)),
				Effect.orDie
			),
		emptiedFor: (aggregate, id) =>
			sql<{ readonly emptied: readonly string[] }>`SELECT emptied FROM ${deletions}
				WHERE aggregate = ${aggregate} AND id = ${storable(id)}`.pipe(
				Effect.map(([found]) => found?.emptied ?? []),
				Effect.orDie
			),
		emptied: (aggregate, id, resource) =>
			done(sql`UPDATE ${deletions} SET emptied = array_append(emptied, ${resource})
				WHERE aggregate = ${aggregate} AND id = ${storable(id)}`),
		forget: (aggregate, ids) =>
			Effect.gen(function* () {
				if (ids.length === 0) return;
				for (const name of yield* standingOf(aggregate)) {
					const table = sql.literal(quoted(name));
					const keys = sql`${ids.map(ordered)}::text[]`;
					const [link, what] = [LINK, WHAT].map((field) => sql.literal(quoted(`value.${field}`)));
					const ofLink = (yield* lacksColumn(sql, quoted(name), `value.${LINK}`))
						? sql`FALSE`
						: sql`(${link!} = ANY (${ids.map(storable)}::text[]) AND ${what!} <> ${ENDED})
							OR (row IS NULL AND left(id, ${-SEQ_LENGTH}) = ANY (${keys}))`;
					yield* sql
						.withTransaction(
							Effect.andThen(
								Effect.andThen(
									sql`SET LOCAL lock_timeout = '500ms'`,
									sql`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`
								),
								sql`DELETE FROM ${table} WHERE id = ANY (${keys}) OR ${ofLink}`
							)
						)
						.pipe(
							Effect.retry({
								while: ({ reason }) => reason._tag === 'LockTimeoutError',
								schedule: Schedule.spaced('1 second')
							})
						);
				}
			}).pipe(done),
		named: (aggregate, { begins, ends, field, id }) =>
			Effect.gen(function* () {
				const ids = new Set<string>();
				for (const name of yield* standingOf(aggregate)) {
					const table = sql.literal(quoted(name));
					const column = `value.${field}`;
					const points = (yield* lacksColumn(sql, quoted(name), column))
						? sql`FALSE`
						: sql`${sql.literal(quoted(column))} = ${storable(id)}`;
					const isPast = !(yield* lacksColumn(sql, quoted(name), `value.${LINK}`));
					const link = isPast ? sql.literal(quoted(`value.${LINK}`)) : sql`NULL::text`;
					const found = yield* sql<Found>`SELECT id, ${link} AS link FROM ${table}
						WHERE (${points} OR (starts_with(id, ${ordered(begins)})
							AND right(id, length(${ordered(ends)}::text)) = ${ordered(ends)}::text))
						AND ${isPast ? sql`${link} IS NOT NULL` : sql`TRUE`}`;
					for (const { id, link } of found)
						ids.add(link === null ? disordered(id) : restored(link));
				}
				return [...ids];
			}).pipe(Effect.orDie),
		lackedBy: (own, aggregate, most) =>
			Effect.gen(function* () {
				const ids = new Set<string>();
				for (const name of yield* standingOf(aggregate)) {
					if (name === own || !(yield* lacksColumn(sql, quoted(name), `value.${LINK}`))) continue;
					const [other, table] = [name, own].map((each) => sql.literal(quoted(each)));
					const found = yield* sql<{ readonly id: string }>`SELECT id FROM ${other!} AS other
						WHERE other.row IS NOT NULL
						AND NOT EXISTS (SELECT 1 FROM ${table!} AS own WHERE own.id = other.id)
						${most === undefined ? sql`` : sql`LIMIT ${most}`}`;
					for (const { id } of found) ids.add(disordered(id));
				}
				return [...ids];
			}).pipe(Effect.orDie)
	};
	return rows;
});

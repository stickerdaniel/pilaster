import * as Effect from 'effect/Effect';
import type { SqlClient } from 'effect/sql/SqlClient';
import { PRODUCT_NAME } from '#repo/core/internal';
import type { NoticeRows, Opens } from './notice-rows.ts';
import { DELETIONS_NAME } from './postgres-deletions.ts';
import { restored, storable } from './postgres-where.ts';

const NAME = `${PRODUCT_NAME}_notices`;

interface Row {
	readonly key: string;
	readonly at: number;
	readonly text: string;
	readonly opens: string | null;
}

export const openNotices = Effect.fnUntraced(function* (sql: SqlClient) {
	const notices = sql(NAME);
	const done = (statement: Effect.Effect<unknown, unknown>) =>
		Effect.orDie(Effect.asVoid(statement));
	const dropDeleted = sql`DELETE FROM ${notices} USING ${sql(DELETIONS_NAME)} AS deleted
		WHERE ${notices}.aggregate = deleted.aggregate AND ${notices}.record = deleted.id`;

	yield* sql.withTransaction(
		Effect.gen(function* () {
			yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${NAME}, 0))`;
			yield* sql`CREATE TABLE IF NOT EXISTS ${notices} (
				id text COLLATE "C" PRIMARY KEY,
				key uuid NOT NULL,
				at float8 NOT NULL,
				held_right text COLLATE "C",
				person text COLLATE "C",
				text text NOT NULL,
				opens text,
				aggregate text COLLATE "C",
				record text COLLATE "C"
			)`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${NAME}_at`)} ON ${notices} (at, id)`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${NAME}_record`)} ON ${notices} (aggregate, record)`;
		})
	);
	yield* dropDeleted;

	const rows: NoticeRows = {
		add: ({ id, at, to, text, opens, about }) =>
			Effect.suspend(() => {
				const [right, person] = 'person' in to ? [null, storable(to.person)] : [to.right, null];
				return done(sql`INSERT INTO ${notices}
					(id, key, at, held_right, person, text, opens, aggregate, record)
					VALUES (${storable(id)}, ${crypto.randomUUID()}, ${at}, ${right}, ${person},
						${storable(text)}, ${opens && JSON.stringify(opens)}, ${about?.aggregate ?? null},
						${about ? storable(about.record) : null})
					ON CONFLICT DO NOTHING`);
			}),
		newest: ({ person, rights, after, take }) =>
			sql<Row>`SELECT key::text, at, text, opens FROM ${notices} WHERE at > ${after}
				AND (person = ${storable(person)} OR held_right = ANY (${[...rights]}::text[]))
				ORDER BY at DESC, id DESC LIMIT ${take}`.pipe(
				Effect.map((found) =>
					found.map(({ key, at, text, opens }) => ({
						key,
						at,
						text: restored(text),
						opens: opens === null ? null : (JSON.parse(opens) as Opens)
					}))
				),
				Effect.orDie
			),
		dropFor: (aggregate, record) =>
			done(sql`DELETE FROM ${notices}
				WHERE aggregate = ${aggregate} AND record = ${storable(record)}`),
		dropBefore: (before) =>
			done(Effect.andThen(sql`DELETE FROM ${notices} WHERE at < ${before}`, dropDeleted)),
		forget: (person) => done(sql`DELETE FROM ${notices} WHERE person = ${storable(person)}`)
	};
	return rows;
});

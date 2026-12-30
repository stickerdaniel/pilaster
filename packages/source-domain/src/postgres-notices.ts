import * as Effect from 'effect/Effect';
import type { SqlClient } from 'effect/sql/SqlClient';
import { PRODUCT_NAME } from '#repo/core/internal';
import { newestFirst, newKey, type Audience } from './notice-keys.ts';
import type { NoticeRows, Opens, Unasked } from './notice-rows.ts';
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
				key text COLLATE "C" NOT NULL,
				at float8 NOT NULL,
				held_right text COLLATE "C",
				person text COLLATE "C",
				text text NOT NULL,
				opens text,
				aggregate text COLLATE "C",
				record text COLLATE "C"
			)`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${NAME}_person`)} ON ${notices} (person, key)`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${NAME}_right`)} ON ${notices} (held_right, key)`;
			yield* sql`CREATE INDEX IF NOT EXISTS ${sql(`${NAME}_record`)} ON ${notices} (aggregate, record)`;
		})
	);
	yield* dropDeleted;

	const newestOf = (
		audience: Audience,
		holders: readonly string[],
		{ after, without }: Unasked,
		take: number
	) => sql`SELECT notice.* FROM unnest(${[...holders]}::text[]) AS asked (holder)
		CROSS JOIN LATERAL (
			SELECT key, at, text, opens FROM ${notices}
			WHERE ${sql(audience === 'person' ? 'person' : 'held_right')} = asked.holder
				AND key > ${after} AND key <> ALL (${[...without]}::text[])
			ORDER BY key DESC LIMIT ${take}
		) AS notice ORDER BY key DESC LIMIT ${take}`;

	const rows: NoticeRows = {
		add: ({ id, at, to, text, opens, about }) =>
			Effect.suspend(() => {
				const [right, person] = 'person' in to ? [null, storable(to.person)] : [to.right, null];
				return done(sql`INSERT INTO ${notices}
					(id, key, at, held_right, person, text, opens, aggregate, record)
					VALUES (${storable(id)}, ${newKey(person === null ? 'right' : 'person', at)}, ${at}, ${right}, ${person},
						${storable(text)}, ${opens && JSON.stringify(opens)}, ${about?.aggregate ?? null},
						${about ? storable(about.record) : null})
					ON CONFLICT DO NOTHING`);
			}),
		newest: ({ person, rights, but, take }) =>
			sql<Row>`(${newestOf('person', [storable(person)], but.person, take)})
				UNION ALL (${newestOf('right', rights, but.right, take)})`.unprepared.pipe(
				Effect.map((found) =>
					found.toSorted(newestFirst).map(({ key, at, text, opens }) => ({
						key,
						at,
						text: restored(text),
						opens: opens === null ? null : (JSON.parse(opens) as Opens)
					}))
				),
				Effect.orDie
			),
		dropFor: (aggregate, records) =>
			done(sql`DELETE FROM ${notices}
				WHERE aggregate = ${aggregate} AND record = ANY (${records.map(storable)}::text[])`),
		dropBefore: (before) =>
			done(Effect.andThen(sql`DELETE FROM ${notices} WHERE at < ${before}`, dropDeleted)),
		forget: (person) => done(sql`DELETE FROM ${notices} WHERE person = ${storable(person)}`)
	};
	return rows;
});

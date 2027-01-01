import * as Effect from 'effect/Effect';
import type { SqlClient } from 'effect/sql/SqlClient';
import { PRODUCT_NAME } from '#repo/core/internal';
import type { KeysNote } from './secret-service.ts';

const NAME = `${PRODUCT_NAME}_secret_keys`;

export const openKeysNote = Effect.fnUntraced(function* (sql: SqlClient) {
	const notes = sql(NAME);
	yield* sql.withTransaction(
		Effect.andThen(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${NAME}, 0))`,
			sql`CREATE TABLE IF NOT EXISTS ${notes} (
				begun boolean PRIMARY KEY CHECK (begun), at timestamptz NOT NULL DEFAULT now()
			)`
		)
	);
	const rows: KeysNote = {
		stands: () =>
			sql`SELECT 1 FROM ${notes}`.pipe(
				Effect.map((found) => found.length > 0),
				Effect.orDie
			),
		write: () =>
			Effect.orDie(
				Effect.asVoid(sql`INSERT INTO ${notes} (begun) VALUES (TRUE) ON CONFLICT DO NOTHING`)
			)
	};
	return rows;
});

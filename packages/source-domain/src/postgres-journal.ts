import * as Effect from 'effect/Effect';
import type { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import type * as Statement from 'effect/sql/Statement';
import type { Journal, Kept, KeptEvent } from './store.ts';

const NAME = 'alchemy_domain_objects';
const KIND = '^(.*?\\.[^/]*)/';
const AFTER_SLASH = '0';
const EVENTS = { from: 'event:', to: 'event;' };

export interface Journals {
	readonly of: (aggregate: string) => Effect.Effect<Journal | undefined>;
}

type Statements = {
	readonly of: (aggregate: string) => Effect.Effect<Journal | undefined, SqlError>;
};

export const openJournals = (sql: SqlClient): Statements => {
	const objects = sql(NAME);
	const known = new Map<string, Journal>();
	const told = new Set<string>();

	const kinds = Effect.map(
		sql<{ readonly kind: string }>`WITH RECURSIVE each(object) AS (
				(SELECT object FROM ${objects} ORDER BY object LIMIT 1)
				UNION ALL
				SELECT (SELECT next.object FROM ${objects} AS next
					WHERE next.object > COALESCE(
						substring(each.object FROM ${KIND}) || ${AFTER_SLASH}, each.object)
					ORDER BY next.object LIMIT 1)
				FROM each WHERE each.object IS NOT NULL
			)
			SELECT DISTINCT substring(object FROM ${KIND}) AS kind FROM each
			WHERE substring(object FROM ${KIND}) IS NOT NULL`,
		(found) => found.map(({ kind }) => kind)
	);

	const journalIn = (kind: string): Journal => {
		const begins = `${kind}/`;
		const end = `${kind}${AFTER_SLASH}`;
		const idOf = (object: string) => object.slice(begins.length);
		const keptIn = (after: string, rest: Statement.Fragment) =>
			sql<{ readonly object: string; readonly version: number }>`
				SELECT object, (value::json ->> 'version')::int AS version FROM ${objects}
				WHERE key = 'meta' AND object < ${end} AND object > ${begins + after} ${rest}`.pipe(
				Effect.map((found) =>
					found.map(({ object, version }): Kept => ({ id: idOf(object), version }))
				),
				Effect.orDie
			);
		return {
			page: (after = '') => keptIn(after, sql`ORDER BY object LIMIT 1000`),
			since: (at) => keptIn('', sql`AND at > ${at}`),
			events: (ids) =>
				sql<{ readonly object: string; readonly value: string }>`
					SELECT object, value FROM ${objects}
					WHERE object = ANY (${ids.map((id) => begins + id)}::text[])
						AND key > ${EVENTS.from} AND key < ${EVENTS.to}
					ORDER BY object, key`.pipe(
					Effect.map((found) =>
						found.map(({ object, value }): KeptEvent => ({
							id: idOf(object),
							...JSON.parse(value)
						}))
					),
					Effect.orDie
				)
		};
	};

	const empty: Journal = {
		page: () => Effect.succeed([]),
		since: () => Effect.succeed([]),
		events: () => Effect.succeed([])
	};

	return {
		of: Effect.fnUntraced(function* (aggregate) {
			const found = known.get(aggregate);
			if (found) return found;
			const [place] = yield* sql<{ readonly stands: boolean }>`
				SELECT to_regclass(${NAME}) IS NOT NULL AS stands`;
			if (!place?.stands) return undefined;
			const [kind, ...others] = (yield* kinds).filter((each) =>
				each.endsWith(`.${aggregate}Aggregate`)
			);
			if (kind === undefined) return empty;
			if (others.length > 0) {
				if (!told.has(aggregate))
					yield* Effect.logWarning(
						`${NAME} holds the events of ${aggregate} under several names: ${[kind, ...others].join(', ')}. The server cannot tell which are its own, so it does not look for records that a list lacks`
					);
				told.add(aggregate);
				return undefined;
			}
			const journal = journalIn(kind);
			known.set(aggregate, journal);
			return journal;
		})
	};
};

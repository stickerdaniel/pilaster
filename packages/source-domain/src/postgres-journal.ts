import type * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import type { SqlClient } from 'effect/sql/SqlClient';
import type { SqlError } from 'effect/sql/SqlError';
import type * as Statement from 'effect/sql/Statement';
import type { Journal, Kept, KeptEvent } from './store.ts';

const NAME = 'alchemy_domain_objects';
const CLASS =
	'[A-Za-z0-9_.]*\\.[A-Za-z0-9_]*(?:Aggregate|(?:View|Projection)(?:V[0-9]+)?(?:Run)?|Policy|Stream|Directory|VaultKeys)';
const KIND = `^((?:[^/]*/)*?${CLASS})/`;
const IS_CLASS = new RegExp(`^${CLASS}/`);
const AFTER_SLASH = '0';
const EVENTS = { from: 'event:', to: 'event;' };

export interface Journals {
	readonly of: (aggregate: Domain.Aggregate.Any) => Effect.Effect<Journal | undefined>;
}

type Statements = {
	readonly of: (aggregate: Domain.Aggregate.Any) => Effect.Effect<Journal | undefined, SqlError>;
};

export const classOf = (model: string, aggregate: string) =>
	`${model}.${aggregate}Aggregate`.replace(/[^A-Za-z0-9_.]/g, '_');

export const openJournals = (sql: SqlClient, model: Domain.Model.Any): Statements => {
	const objects = sql(NAME);
	const known = new Map<Domain.Aggregate.Any, Journal>();
	const told = new Set<string>();

	const kinds = Effect.map(
		sql<{ readonly object: string; readonly kind: string }>`WITH RECURSIVE each(object) AS (
				(SELECT object FROM ${objects} ORDER BY object LIMIT 1)
				UNION ALL
				SELECT (SELECT next.object FROM ${objects} AS next
					WHERE next.object > COALESCE(
						substring(each.object FROM ${KIND}) || ${AFTER_SLASH}, each.object)
					ORDER BY next.object LIMIT 1)
				FROM each WHERE each.object IS NOT NULL
			)
			SELECT object, substring(object FROM ${KIND}) AS kind FROM each
			WHERE substring(object FROM ${KIND}) IS NOT NULL`,
		(found) =>
			found.map(({ object, kind }) => ({
				kind,
				isClear: !IS_CLASS.test(object.slice(kind.length + 1))
			}))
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
			const { aggregateName } = aggregate;
			const [place] = yield* sql<{ readonly stands: boolean }>`
				SELECT to_regclass(${NAME}) IS NOT NULL AS stands`;
			if (!place?.stands) return undefined;
			const leave = Effect.fnUntraced(function* (reason: string) {
				if (!told.has(aggregateName))
					yield* Effect.logWarning(
						`${reason}. The server does not look for records that a list lacks`
					);
				told.add(aggregateName);
				return undefined;
			});
			if (!model.definitions.aggregates.includes(aggregate))
				return yield* leave(
					`layerPostgres has the model ${model.modelName}, and ${aggregateName} is not in it. Give each model a layerPostgres of its own`
				);
			const own = classOf(model.modelName, aggregateName);
			const all = yield* kinds;
			const [kind, ...others] = all
				.map(({ kind }) => kind)
				.filter((each) => each === own || each.endsWith(`/${own}`));
			if (others.length > 0)
				return yield* leave(
					`${NAME} holds the events of ${aggregateName} under several names: ${[kind, ...others].join(', ')}. The server cannot tell which are its own`
				);
			if (kind === undefined)
				return all.every(({ isClear }) => isClear)
					? empty
					: yield* leave(
							`${NAME} has a host with a name like a class of Domain, so nobody can tell where the events of ${aggregateName} are`
						);
			const journal = journalIn(kind);
			known.set(aggregate, journal);
			return journal;
		})
	};
};

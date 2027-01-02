import type * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import {
	idsIn,
	limitOf,
	mergedInto,
	MOST_REFERENCES,
	referredIn,
	refuse,
	relationsOf
} from '#repo/core/internal';
import { deletedIn } from './deletion.ts';
import { addedIn } from './named.ts';
import { isShownTo } from './references.ts';
import { chosenFrom } from './origin.ts';
import type { AnyRecord } from './sight.ts';
import {
	Standing,
	Standings,
	standings,
	type Asked,
	type Input,
	type StandingFor
} from './standing.ts';
import type { RecordStore } from './store.ts';

interface Held {
	readonly record: AnyRecord & { readonly revision: number };
}

interface Host {
	readonly get: (id: string) => Effect.Effect<unknown>;
}

export const hostOf = (aggregate: Domain.Aggregate.Any) =>
	Effect.flatMap(Effect.serviceOption(aggregate as unknown as Context.Key<never, Host>), (host) =>
		host._tag === 'Some'
			? Effect.succeed(host.value)
			: Effect.die(new Error(`Nobody can read ${aggregate.aggregateName} here`))
	);

export const NOTHING = { revision: null, lost: [], gone: [] };

export const recordOf = (own: Domain.Aggregate.Any, id: string) =>
	Effect.gen(function* () {
		const held = yield* (yield* hostOf(own)).get(id);
		return (held as Partial<Held> | null)?.record;
	});

export const standingOf =
	({ aggregate, schema, holds }: Asked): StandingFor =>
	(person, { id }) =>
		Effect.gen(function* () {
			const own = aggregate();
			const record = yield* recordOf(own, id);
			if (!record) return NOTHING;
			const named = relationsOf(schema).flatMap((relation) => {
				const { field, input } = relation;
				const target = chosenFrom(
					relation.relation(),
					`The field ${field} of ${own.aggregateName}`
				);
				return referredIn(relation, record[input]).map(({ path, id }) => ({
					field: path,
					id,
					target
				}));
			});
			const found = yield* Effect.forEach(
				named,
				({ field, id, target }) =>
					Effect.gen(function* () {
						const { origin } = target;
						const state = yield* (yield* hostOf(origin.aggregate)).get(id);
						if (deletedIn(state)) return [];
						const stored = origin.storedIn(state);
						if (stored && matches(origin.choosable, stored)) return [];
						const isSeen = isShownTo(holds, person, target, state);
						return [{ field, id, isGone: stored === null, isSeen }];
					}),
				{ concurrency: 8 }
			);
			return { revision: record.revision, lost: found.flat(), gone: [] };
		});

export const goneOf =
	({ aggregate, schema }: Asked): StandingFor =>
	(_, { id, changes }) =>
		Effect.gen(function* () {
			const own = aggregate();
			const sent = changes as Readonly<Record<string, unknown>>;
			const grown = relationsOf(schema).filter(
				({ field, isList }) => isList && addedIn(sent[field]).length > 0
			);
			const record = grown.length > 0 ? yield* recordOf(own, id) : undefined;
			if (!record) return NOTHING;
			const next = mergedInto(schema.fields, record, sent) as AnyRecord;
			const full = grown.filter(({ field }) => {
				const most = limitOf(schema.fields[field] ?? Schema.Never) ?? MOST_REFERENCES;
				return new Set(idsIn(next[field])).size > most;
			});
			const kept = full.flatMap(({ field, relation }) => {
				const added = addedIn(sent[field]);
				const { origin } = chosenFrom(relation(), `The field ${field} of ${own.aggregateName}`);
				return idsIn(next[field]).flatMap((id) =>
					added.includes(id) ? [] : [{ field, id, target: origin.aggregate }]
				);
			});
			const found = yield* Effect.forEach(
				kept,
				({ field, id, target }) =>
					Effect.gen(function* () {
						const state = yield* (yield* hostOf(target)).get(id);
						return deletedIn(state) ? [{ field, id }] : [];
					}),
				{ concurrency: 8 }
			);
			return { ...NOTHING, gone: found.flat() };
		});

export const guardsOf = (asking: Context.Key<unknown, unknown>) =>
	Layer.effect(
		Standings,
		Effect.map(
			Effect.context<RecordStore>(),
			(served) =>
				(effect, { rpc, payload }) =>
					Effect.gen(function* () {
						const person = yield* asking as Context.Key<never, unknown>;
						const { input } = payload as { readonly input: Input };
						const read = standings.get(rpc) ?? refuse(`${rpc._tag} refers to no record`);
						const standing = yield* Effect.provideContext(read(person, input), served);
						return yield* Effect.provideService(effect, Standing, standing);
					})
		)
	);

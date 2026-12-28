import type * as Domain from '@alchemy.run/domain';
import { matches } from '@alchemy.run/domain/Filter';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { referredIn, refuse, relationsOf } from '#repo/core/internal';
import { isShownTo } from './references.ts';
import { chosenFrom } from './origin.ts';
import type { AnyRecord } from './sight.ts';
import { Standing, Standings, standings, type Asked, type StandingFor } from './standing.ts';

interface Held {
	readonly record: AnyRecord & { readonly revision: number };
}

interface Host {
	readonly get: (id: string) => Effect.Effect<unknown>;
}

const hostOf = (aggregate: Domain.Aggregate.Any) =>
	Effect.flatMap(Effect.serviceOption(aggregate as unknown as Context.Key<never, Host>), (host) =>
		host._tag === 'Some'
			? Effect.succeed(host.value)
			: Effect.die(new Error(`Nobody can read ${aggregate.aggregateName} here`))
	);

export const standingOf =
	({ aggregate, schema, holds }: Asked): StandingFor =>
	(person, id) =>
		Effect.gen(function* () {
			const own = aggregate();
			const held = (yield* (yield* hostOf(own)).get(id)) as Held | null;
			if (!held) return { revision: null, lost: [] };
			const { record } = held;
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
						const stored = origin.storedIn(state);
						if (stored && matches(origin.choosable, stored)) return [];
						const isSeen = isShownTo(holds, person, target, state);
						return [{ field, id, isGone: stored === null, isSeen }];
					}),
				{ concurrency: 8 }
			);
			return { revision: record.revision, lost: found.flat() };
		});

export const guardsOf = (asking: Context.Key<unknown, unknown>) =>
	Layer.effect(
		Standings,
		Effect.map(
			Effect.context<never>(),
			(hosts) =>
				(effect, { rpc, payload }) =>
					Effect.gen(function* () {
						const person = yield* asking as Context.Key<never, unknown>;
						const { id } = (payload as { readonly input: { readonly id: string } }).input;
						const read = standings.get(rpc) ?? refuse(`${rpc._tag} refers to no record`);
						const standing = yield* Effect.provideContext(read(person, id), hosts);
						return yield* Effect.provideService(effect, Standing, standing);
					})
		)
	);

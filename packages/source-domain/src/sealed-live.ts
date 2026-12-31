import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { secretsIn } from '#repo/core/internal';
import type { Listed } from './origin.ts';
import { openRows } from './reader.ts';
import { SecretKeys } from './secret-service.ts';
import type { Selection } from './store.ts';

const openSealed = (listed: readonly Listed[]) => {
	const tables = new Map(listed.map((each) => [each.origin.aggregate.aggregateName, each]));
	return Effect.map(
		Effect.forEach([...tables.values()], (each) =>
			Effect.map(openRows(each), (table) => {
				const isSet = secretsIn(each.shape.schema.fields).map((field) => ({
					[field]: { not: null }
				}));
				return table.count({ where: { OR: isSet } } as unknown as Selection<never>);
			})
		),
		(counts) => Effect.map(Effect.all(counts), (each) => each.reduce((sum, one) => sum + one, 0))
	);
};

export const sealedIn = (listed: readonly Listed[]) => Effect.flatten(openSealed(listed));

export const sealedLive = (listed: readonly Listed[]) =>
	Layer.effectDiscard(
		Effect.gen(function* () {
			const { counts } = yield* SecretKeys;
			yield* counts(yield* openSealed(listed));
		})
	);

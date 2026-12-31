import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { secretsIn } from '#repo/core/internal';
import type { Listed } from './origin.ts';
import { openRows } from './reader.ts';
import { SecretKeys } from './secret-service.ts';
import { openKeysNote, type Selection } from './store.ts';

export const sealedIn = (listed: readonly Listed[]) => {
	const tables = new Map(listed.map((each) => [each.origin.aggregate.aggregateName, each]));
	return Effect.map(
		Effect.forEach([...tables.values()], (each) =>
			Effect.flatMap(openRows(each), (table) => {
				const isSet = secretsIn(each.shape.schema.fields).map((field) => ({
					[field]: { not: null }
				}));
				return table.count({ where: { OR: isSet } } as unknown as Selection<never>);
			})
		),
		(counts) => counts.reduce((sum, each) => sum + each, 0)
	);
};

export const keysNoteLive = Layer.effectDiscard(
	Effect.gen(function* () {
		const { remembers } = yield* SecretKeys;
		yield* remembers(yield* openKeysNote);
	})
);

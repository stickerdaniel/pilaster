import type { ImportOutOfOrder, UnexpectedVersion } from '@alchemy.run/domain/Aggregate';
import * as Effect from 'effect/Effect';

export interface Imports {
	readonly get: (id: string) => Effect.Effect<unknown>;
	readonly import: (
		id: string,
		events: readonly unknown[],
		options: { readonly commandId: string; readonly expectedVersion: number }
	) => Effect.Effect<unknown, UnexpectedVersion | ImportOutOfOrder>;
}

export const importOnce = (
	records: Imports,
	id: string,
	eventAt: (version: number, state: unknown) => unknown,
	commandId: string
) => {
	const at = (version: number): Effect.Effect<void> =>
		Effect.gen(function* () {
			const event = eventAt(version, yield* records.get(id));
			if (event === undefined) return;
			yield* records.import(id, [event], { commandId, expectedVersion: version });
		}).pipe(
			Effect.catchTag('UnexpectedVersion', ({ version }) => at(version)),
			Effect.orDie
		);
	return at(0);
};

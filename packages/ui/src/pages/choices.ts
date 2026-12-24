import * as Effect from 'effect/Effect';
import { Query } from 'effect/ui';
import { ChoicesUnread, ReadChoices } from '#repo/fields';
import { isFinal } from '../resource/resource-queries.ts';
import { Caller } from '../session/sessions.ts';
import type { Kit } from './kit.ts';

const timesLeft = Effect.gen(function* () {
	const signals = [yield* Query.Visibility, yield* Query.Connectivity];
	let count = 0;
	yield* Effect.forEach(signals, ({ subscribe }) =>
		Effect.acquireRelease(
			Effect.sync(() =>
				subscribe((value) => {
					if (!value) count += 1;
				})
			),
			(release) => Effect.sync(release)
		)
	);
	return () => count;
});

export const choicesFrom = (kits: readonly Kit[]) =>
	ReadChoices.toLayer(
		Effect.gen(function* () {
			const { whileSignedIn } = yield* Caller;
			const left = yield* timesLeft;
			const sources = new Map(
				yield* Effect.forEach(kits, ({ resource: { resourceName }, queries: { Source } }) =>
					Effect.map(Source, (source) => [resourceName, source] as const)
				)
			);
			return ({ resource, form, field, search, follows }) => {
				const source = sources.get(resource);
				if (!source) return Effect.fail(new ChoicesUnread({ refused: true }));
				return whileSignedIn(
					source.choices(field as never, {
						search,
						values: follows as never,
						form: `${resource} ${form} ${left()}`
					})
				).pipe(Effect.mapError((failure) => new ChoicesUnread({ refused: isFinal(failure) })));
			};
		})
	);

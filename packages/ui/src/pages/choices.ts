import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { Query } from 'effect/ui';
import type { AnyResource, SourceOf } from '#repo/core/internal';
import { ChoicesUnread, ReadChoices, type Choices } from '#repo/fields/internal';
import { isFinal, queriesOf } from '../resource/resource-queries.ts';
import { Caller } from '../session/sessions.ts';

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

export const choicesFrom = (resources: readonly AnyResource[]) =>
	ReadChoices.toLayer(
		Effect.gen(function* () {
			const { whileSignedIn } = yield* Caller;
			const left = yield* timesLeft;
			const sources = yield* Effect.context<SourceOf<string>>();
			const earlier = new Map<string, Choices>();
			let current = '';
			return ({ resource, form, field, search, follows, other }) => {
				const asker = resources.find(({ resourceName }) => resourceName === resource);
				if (!asker) return Effect.fail(new ChoicesUnread({ refused: true }));
				const source = Context.get(sources, queriesOf(asker).Source);
				if (current !== `${resource} ${form}`) earlier.clear();
				current = `${resource} ${form}`;
				const asked = JSON.stringify([field, follows]);
				const stillOffered = (found: Choices) => {
					if (search !== '' || Object.keys(follows).length === 0) return found;
					const offered = found.entries.length === 0 ? (earlier.get(asked) ?? found) : found;
					earlier.set(asked, offered);
					return offered;
				};
				return whileSignedIn(
					source.choices(field as never, {
						search,
						values: follows as never,
						...(form !== undefined && { form: `${resource} ${form} ${left()}` }),
						...(other !== undefined && { other })
					})
				).pipe(
					Effect.map(stillOffered),
					Effect.mapError((failure) => new ChoicesUnread({ refused: isFinal(failure) }))
				);
			};
		})
	);

import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { Query } from 'effect/ui';
import type { Offers, SourceOf } from '#repo/core/internal';
import { ChoicesUnread, ReadChoices, type Choices } from '#repo/fields/internal';
import { isFinal, queriesOf } from '../resource/resource-queries.ts';
import { Caller } from '../session/sessions.ts';
import type { Setup } from './kit.ts';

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

const unread = (refused: boolean) => new ChoicesUnread({ refused });

export const choicesFrom = ({ panel: { resources }, bound }: Pick<Setup, 'panel' | 'bound'>) =>
	ReadChoices.toLayer(
		Effect.gen(function* () {
			const { whileSignedIn } = yield* Caller;
			const left = yield* timesLeft;
			const sources = yield* Effect.context<SourceOf<string>>();
			const earlier = new Map<string, Choices>();
			let current = '';
			return ({ resource, form, field, search, follows }) => {
				const asker = resources.find(({ resourceName }) => resourceName === resource);
				if (!asker) return Effect.fail(unread(true));
				const source = Context.get(sources, queriesOf(asker).Source);
				if (current !== `${resource} ${form}`) earlier.clear();
				current = `${resource} ${form}`;
				const asked = JSON.stringify([field, follows]);
				const told = (offers: Offers) =>
					offers.entries.some(({ detail }) => detail !== undefined)
						? Effect.tryPromise({
								try: async () => {
									const { withDetails } = await import('./choice-details.ts');
									return withDetails(resources, bound, asker, field, offers);
								},
								catch: () => unread(false)
							})
						: Effect.succeed(offers as Choices);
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
						form: `${resource} ${form} ${left()}`
					})
				).pipe(
					Effect.mapError((failure) => unread(isFinal(failure))),
					Effect.flatMap(told),
					Effect.map(stillOffered)
				);
			};
		})
	);

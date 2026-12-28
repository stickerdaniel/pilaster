import type * as Context from 'effect/Context';
import * as Deferred from 'effect/Deferred';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Semaphore from 'effect/Semaphore';
import { mayRead, type SearchAnswer } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { readerOf, type Person } from './reader.ts';
import type { Searched, searchOf } from './search.ts';
import { termIn } from './store.ts';

const [FEWEST_LETTERS, MOST_HITS] = [2, 3];

interface Pace {
	readonly atOnce: number;
	readonly part: Duration.Input;
	readonly whole: Duration.Input;
}

const TOGETHER: Pace = { atOnce: 5, part: '1 second', whole: '3 seconds' };
const ALONE: Pace = { atOnce: 2, part: '5 seconds', whole: '10 seconds' };

type Group = SearchAnswer['groups'][number];

export const searchLive = (
	{ person: asker, holds }: Setup<never, never>,
	PilasterSearch: ReturnType<typeof searchOf>,
	searched: readonly Searched[]
) =>
	PilasterSearch.toLayer(
		Effect.gen(function* () {
			const scope = yield* Effect.scope;
			const offered = yield* Effect.forEach(
				searched.filter(({ listed }) => {
					const { inSearch, search } = listed.resource();
					return inSearch && search.length > 0;
				}),
				({ listed, log }) =>
					Effect.map(readerOf({ holds }, listed, log), ({ find }) => ({ listed, find }))
			);

			const paced = Effect.fnUntraced(function* ({ atOnce, part, whole }: Pace) {
				const seats = yield* Semaphore.make(atOnce);
				const lanes = new Map(
					offered.map(({ listed }) => [listed.resourceName, Semaphore.makeUnsafe(1)])
				);
				const laneOf = (name: string) => lanes.get(name) ?? Semaphore.makeUnsafe(1);
				const inTime = <A, E>(name: string, ask: Effect.Effect<A, E>) =>
					Effect.gen(function* () {
						const begun = yield* Deferred.make<void>();
						const asking = yield* Effect.forkIn(
							Effect.andThen(Deferred.succeed(begun, undefined), ask).pipe(
								seats.withPermits(1),
								laneOf(name).withPermits(1)
							),
							scope
						);
						return yield* Deferred.await(begun).pipe(
							Effect.andThen(Effect.timeout(Fiber.join(asking), part)),
							Effect.ensuring(Effect.sync(() => asking.interruptUnsafe()))
						);
					});
				return (asked: typeof offered, person: Person, term: string) =>
					Effect.gen(function* () {
						const answers = new Map<string, Group>();
						yield* Effect.forEach(
							asked,
							({ listed: { resourceName }, find }) =>
								inTime(resourceName, find(person, { search: term, take: MOST_HITS })).pipe(
									Effect.catchTag('FieldUnseen', () => Effect.succeed({ count: 0, hits: [] })),
									Effect.map((found) => {
										answers.set(resourceName, { resource: resourceName, ...found });
									}),
									Effect.catchCause((cause) =>
										Effect.logWarning(`The search in ${resourceName} has no answer`, cause)
									)
								),
							{ concurrency: 'unbounded', discard: true }
						).pipe(Effect.timeoutOption(whole));
						const names = asked.map(({ listed }) => listed.resourceName);
						return {
							groups: names.flatMap((name) => {
								const group = answers.get(name);
								return group && group.count > 0 ? [group] : [];
							}),
							unanswered: names.filter((name) => !answers.has(name))
						};
					});
			});
			const [together, alone] = [yield* paced(TOGETHER), yield* paced(ALONE)];

			return Effect.fn(function* ({
				term,
				only
			}: {
				readonly term: string;
				readonly only: string | null;
			}) {
				const person = yield* asker as unknown as Context.Key<never, Person>;
				const holdsRight = holds(person as never);
				const asked = offered.filter(
					({ listed }) =>
						(only === null || only === listed.resourceName) &&
						mayRead(listed.resource(), 'list', holdsRight)
				);
				const isShort = [...termIn(term)].length < FEWEST_LETTERS;
				const search = only === null ? together : alone;
				return yield* search(isShort ? [] : asked, person, term);
			});
		}) as never
	);

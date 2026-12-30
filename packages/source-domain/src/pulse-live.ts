import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { keyHashOf, type Desk, type HereWord, type Pulse, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { StoreOfPerson } from './desk.ts';
import type { Actor } from './flat.ts';
import { whoIsHere, type Reading } from './here-live.ts';
import type { Person } from './reader.ts';
import type { pulseOf } from './pulse.ts';
import { IMPORT } from './run.ts';
import { standsOf } from './run-rows.ts';
import { openRunRows } from './store.ts';

export type ListRights = ReadonlyMap<string, Right>;

const changedSince = Effect.fnUntraced(function* (held: string | null, desk: Desk) {
	const revision = yield* keyHashOf(JSON.stringify(desk));
	return revision === held ? null : { revision, ...desk };
});

export const pulseLive = (
	{ person: asker, holds }: Setup<Right, Actor>,
	PilasterPulse: ReturnType<typeof pulseOf<Right, Actor>>,
	{ Store }: StoreOfPerson,
	rights: ListRights,
	readings: ReadonlyMap<string, Reading>
) =>
	PilasterPulse.toLayer(
		Effect.gen(function* () {
			const desks = yield* Store;
			const rows = yield* openRunRows;
			const hereFor = yield* whoIsHere({ holds: holds as never }, readings);

			const runsOf = (person: Actor) =>
				Effect.map(rows.own(person.id), (own) =>
					own.map(({ id, resource, action, began, count, left, leftOut, end, ...standing }) => ({
						id,
						resource,
						action,
						began,
						count,
						done: standing.done,
						left,
						...(action === IMPORT && { leftOut }),
						stands: standsOf(end, standing)
					}))
				);
			const deskOf = Effect.fnUntraced(function* (person: Actor) {
				const { pins, views } = yield* desks.get(person.id);
				const holdsRight = holds(person);
				const mayList = (name: string) => {
					const [resource = name] = name.split('/');
					const right = rights.get(resource);
					return !right || holdsRight(right);
				};
				return {
					pins: pins && pins.filter(mayList),
					views: views.filter(({ resource }) => mayList(resource))
				};
			});

			return Effect.fn(function* (held: {
				readonly desk: string | null;
				readonly here?: HereWord;
			}) {
				const person = yield* asker as Context.Key<never, Actor>;
				const here =
					held.here &&
					(yield* hereFor(person as Person, held.here).pipe(
						Effect.catchCause((cause) => Effect.as(Effect.logError(cause), undefined))
					));
				return {
					...(here && { here }),
					runs: yield* runsOf(person),
					desk: yield* changedSince(held.desk, yield* deskOf(person))
				} satisfies Pulse;
			});
		}) as never
	);

import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { keyHashOf, type HereWord, type Pulse, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { StoreOfPerson } from './desk.ts';
import type { Actor } from './flat.ts';
import { whoIsHere, type Reading } from './here-live.ts';
import type { Person } from './reader.ts';
import type { pulseOf } from './pulse.ts';
import { IMPORT } from './run.ts';
import { standsOf } from './run-rows.ts';
import { openRunRows } from './store.ts';
import { listsFor, toldTo } from './team-told.ts';
import { PANEL, PilasterTeam } from './team.ts';

export type ListRights = ReadonlyMap<string, Right>;

const changedSince = Effect.fnUntraced(function* <Kept extends object>(
	held: string | null,
	kept: Kept
) {
	const revision = yield* keyHashOf(JSON.stringify(kept));
	return revision === held ? null : { revision, ...kept };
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
			const teams = yield* PilasterTeam;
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
					const right = rights.get(name);
					return !right || holdsRight(right);
				};
				return {
					pins: pins && pins.filter(mayList),
					views: views.filter(({ resource }) => mayList(resource))
				};
			});

			const teamOf = Effect.fnUntraced(function* (person: Actor) {
				const { views } = yield* teams.get(PANEL);
				const now = yield* Clock.currentTimeMillis;
				const listOf = listsFor(readings, { person, holds: holds(person), now });
				return {
					views: views.flatMap((view) => {
						const list = listOf(view);
						return list ? [toldTo(list, person, view)] : [];
					})
				};
			});
			const wholeWithout = <A, E, R>(asked: Effect.Effect<A, E, R>) =>
				Effect.catchCause(asked, (cause) => Effect.as(Effect.logError(cause), undefined));

			return Effect.fn(function* (held: {
				readonly desk: string | null;
				readonly team?: string | null;
				readonly here?: HereWord;
			}) {
				const person = yield* asker as Context.Key<never, Actor>;
				const here = held.here && (yield* wholeWithout(hereFor(person as Person, held.here)));
				const { team: revision } = held;
				const team =
					revision === undefined
						? undefined
						: yield* wholeWithout(
								Effect.flatMap(teamOf(person), (told) => changedSince(revision, told))
							);
				return {
					...(here && { here }),
					...(team !== undefined && { team }),
					runs: yield* runsOf(person),
					desk: yield* changedSince(held.desk, yield* deskOf(person))
				} satisfies Pulse;
			});
		}) as never
	);

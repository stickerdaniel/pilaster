import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { keyHashOf, type HereWord, type Pulse, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { StoreOfPerson } from './desk.ts';
import type { Actor } from './flat.ts';
import { whoIsHere } from './here-live.ts';
import type { MarksOfPerson } from './notice-marks.ts';
import type { Readings } from './notices-live.ts';
import { noticesFor } from './notices-read-live.ts';
import type { Person } from './reader.ts';
import { orLeftOut, soonOrLeftOut } from './pulse-part.ts';
import type { pulseOf } from './pulse.ts';
import { IMPORT } from './run.ts';
import { standsOf } from './run-rows.ts';
import { openRunRows } from './store.ts';
import { allToldTo } from './team-told.ts';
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
	{ session, person: asker, holds }: Setup<Right, Actor>,
	PilasterPulse: ReturnType<typeof pulseOf<Right, Actor>>,
	{ Store }: StoreOfPerson,
	marks: Pick<MarksOfPerson, 'Store'>,
	rights: ListRights,
	readings: Readings
) =>
	PilasterPulse.toLayer(
		Effect.gen(function* () {
			const desks = yield* Store;
			const teams = yield* PilasterTeam;
			const rows = yield* openRunRows;
			const hereFor = yield* whoIsHere({ holds: holds as never }, readings);
			const noticesOf = yield* noticesFor({ session, holds: holds as never }, marks, readings);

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
				return { views: yield* allToldTo(readings, { person, holds: holds(person), now }, views) };
			});
			const teamSince = (revision: string | null, person: Actor) =>
				soonOrLeftOut(Effect.flatMap(teamOf(person), (told) => changedSince(revision, told)));

			return Effect.fn(function* (held: {
				readonly desk: string | null;
				readonly team?: string | null;
				readonly here?: HereWord;
				readonly notices?: true;
			}) {
				const person = yield* asker as Context.Key<never, Actor>;
				const here = held.here && (yield* orLeftOut(hereFor(person as Person, held.here)));
				const [team, notices, runs, desk] = yield* Effect.all(
					[
						held.team === undefined ? Effect.undefined : teamSince(held.team, person),
						soonOrLeftOut(noticesOf(person as Person, held.notices === true)),
						runsOf(person),
						Effect.flatMap(deskOf(person), (kept) => changedSince(held.desk, kept))
					],
					{ concurrency: 'unbounded' }
				);
				return {
					...(here && { here }),
					...(team !== undefined && { team }),
					...(notices && { notices }),
					runs,
					desk
				} satisfies Pulse;
			});
		}) as never
	);

import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { keyHashOf, type Desk, type HereWord, type Pulse, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { StoreOfPerson } from './desk.ts';
import type { Actor } from './flat.ts';
import { whoIsHere } from './here-live.ts';
import type { Readings } from './notices-live.ts';
import { noticesFor } from './notices-read-live.ts';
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
	{ session, person: asker, holds }: Setup<Right, Actor>,
	PilasterPulse: ReturnType<typeof pulseOf<Right, Actor>>,
	{ Store }: StoreOfPerson,
	rights: ListRights,
	readings: Readings
) =>
	PilasterPulse.toLayer(
		Effect.gen(function* () {
			const desks = yield* Store;
			const rows = yield* openRunRows;
			const hereFor = yield* whoIsHere({ holds: holds as never }, readings);
			const noticesOf = yield* noticesFor({ session, holds: holds as never }, readings);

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
			const deskOf = (person: Actor, { pins, views }: Desk) => {
				const holdsRight = holds(person);
				const mayList = (name: string) => {
					const right = rights.get(name);
					return !right || holdsRight(right);
				};
				return {
					pins: pins && pins.filter(mayList),
					views: views.filter(({ resource }) => mayList(resource))
				};
			};
			const orNone = <A>(name: string, part: Effect.Effect<A>) =>
				Effect.catchCause(part, (cause) =>
					Effect.as(Effect.logError(`The pulse of a tab lacks ${name}`, cause), undefined)
				);

			return Effect.fn(function* (held: {
				readonly desk: string | null;
				readonly here?: HereWord;
				readonly notices?: true;
			}) {
				const person = yield* asker as Context.Key<never, Actor>;
				const here =
					held.here && (yield* orNone('who is here', hereFor(person as Person, held.here)));
				const desk = yield* desks.get(person.id);
				const notices = yield* orNone(
					'the notices',
					noticesOf(person as Person, desk.notices ?? [], held.notices === true)
				);
				return {
					...(here && { here }),
					...(notices && { notices }),
					runs: yield* runsOf(person),
					desk: yield* changedSince(held.desk, deskOf(person, desk))
				} satisfies Pulse;
			});
		}) as never
	);

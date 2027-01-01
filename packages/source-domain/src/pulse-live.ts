import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import {
	keyHashOf,
	type GivenResult,
	type HereWord,
	type Pulse,
	type Right
} from '#repo/core/internal';
import type { AskerKey, Setup } from './aggregate.ts';
import type { StoreOfPerson } from './desk.ts';
import type { Actor } from './flat.ts';
import { whoIsHere } from './here-live.ts';
import type { MarksOfPerson } from './notice-marks.ts';
import type { Readings } from './notices-live.ts';
import { noticesFor } from './notices-read-live.ts';
import type { Person } from './reader.ts';
import { orLeftOut, soonOrLeftOut } from './pulse-part.ts';
import type { pulseOf } from './pulse.ts';
import { closedIn, workIn } from './run-closed.ts';
import { IMPORT, type Working } from './run.ts';
import { standsOf, type OwnRow } from './run-rows.ts';
import type { Searched } from './search.ts';
import { waitingIn } from './waiting-live.ts';
import { openRunRows } from './store.ts';
import { allToldTo } from './team-told.ts';
import { PANEL, PilasterTeam } from './team.ts';

type ListRights = ReadonlyMap<string, Right>;

const changedSince = Effect.fnUntraced(function* <Kept extends object>(
	held: string | null,
	kept: Kept
) {
	const revision = yield* keyHashOf(JSON.stringify(kept));
	return revision === held ? null : { revision, ...kept };
});

interface Serves {
	readonly rights: ListRights;
	readonly readings: Readings;
	readonly works: readonly Working[];
	readonly marks: Pick<MarksOfPerson, 'Store'>;
	readonly searched: readonly Searched[];
}

const given = ({ made, erased }: OwnRow): GivenResult | undefined => {
	if (made === 'text') return { _tag: 'Text' };
	if (made && 'name' in made) return { _tag: 'File', name: made.name, size: made.size };
	return erased ? { _tag: 'Erased' } : undefined;
};

export const pulseLive = (
	setup: Setup<Right, Actor>,
	PilasterPulse: ReturnType<typeof pulseOf<Right, Actor>>,
	{ Store }: StoreOfPerson,
	{ rights, readings, works, marks, searched }: Serves
) => {
	const { session, person: asker, holds } = setup;
	const toldTo = Schema.encodeEffect(Schema.toCodecJson(asker.schema));
	return PilasterPulse.toLayer(
		Effect.gen(function* () {
			const desks = yield* Store;
			const teams = yield* PilasterTeam;
			const rows = yield* openRunRows;
			const hereFor = yield* whoIsHere({ holds: holds as never }, readings);
			const noticesOf = yield* noticesFor({ session, holds: holds as never }, marks, readings);

			const waitingOf = yield* waitingIn({ holds: holds as never }, readings);

			const resultOf = (row: OwnRow, person: Actor) => {
				const work = workIn(works, row);
				if (!work || row.end?.how !== 'done') return undefined;
				const closed = closedIn(setup, searched, work, row.reads, person);
				return closed ? ({ _tag: 'Closed' } as const) : given(row);
			};
			const runsOf = (person: Actor) =>
				Effect.map(rows.own(person.id), (own) =>
					own.map((row) => {
						const { id, resource, action, began, count, done, left, leftOut, end } = row;
						const result = resultOf(row, person);
						return {
							id,
							resource,
							action,
							began,
							count,
							done,
							left,
							...(action === IMPORT && { leftOut }),
							stands: standsOf(end, row),
							...(result && { result })
						};
					})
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
				readonly waiting?: true;
			}) {
				const person = yield* asker as AskerKey<never, Actor>;
				const here = held.here && (yield* orLeftOut(hereFor(person as Person, held.here)));
				const [team, notices, waiting, runs, desk] = yield* Effect.all(
					[
						held.team === undefined ? Effect.undefined : teamSince(held.team, person),
						soonOrLeftOut(noticesOf(person as Person, held.notices === true)),
						held.waiting ? soonOrLeftOut(waitingOf(person as Person)) : Effect.undefined,
						runsOf(person),
						Effect.flatMap(deskOf(person), (kept) => changedSince(held.desk, kept))
					],
					{ concurrency: 'unbounded' }
				);
				const told = yield* Effect.annotateLogs(orLeftOut(toldTo(person)), 'person', person.id);
				return {
					...(here && { here }),
					...(team !== undefined && { team }),
					...(notices && { notices }),
					...(waiting && { waiting }),
					runs,
					desk,
					...(told !== undefined && { person: told })
				} satisfies Pulse;
			});
		}) as never
	);
};

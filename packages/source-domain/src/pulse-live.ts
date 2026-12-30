import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import {
	keyHashOf,
	type Desk,
	type GivenResult,
	type HereWord,
	type Pulse,
	type Right
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { StoreOfPerson } from './desk.ts';
import type { Actor } from './flat.ts';
import { whoIsHere, type Reading } from './here-live.ts';
import type { Person } from './reader.ts';
import type { pulseOf } from './pulse.ts';
import { closedIn, IMPORT, workIn, type Working } from './run.ts';
import { standsOf, type OwnRow } from './run-rows.ts';
import type { Searched } from './search.ts';
import { openRunRows } from './store.ts';

type ListRights = ReadonlyMap<string, Right>;

const changedSince = Effect.fnUntraced(function* (held: string | null, desk: Desk) {
	const revision = yield* keyHashOf(JSON.stringify(desk));
	return revision === held ? null : { revision, ...desk };
});

interface Serves {
	readonly rights: ListRights;
	readonly readings: ReadonlyMap<string, Reading>;
	readonly works: readonly Working[];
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
	{ rights, readings, works, searched }: Serves
) => {
	const { person: asker, holds } = setup;
	return PilasterPulse.toLayer(
		Effect.gen(function* () {
			const desks = yield* Store;
			const rows = yield* openRunRows;
			const hereFor = yield* whoIsHere({ holds: holds as never }, readings);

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
					const right = rights.get(name);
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
};

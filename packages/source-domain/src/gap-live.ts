import * as Effect from 'effect/Effect';
import { LIST_PLACE, mayHide, refuse } from '#repo/core/internal';
import { placeIn, type Place } from './ordering.ts';
import { listedFor } from './origin.ts';
import { cellOf, positionOf, print } from './paging.ts';
import { openPlaces } from './reader.ts';
import { isShownTo } from './references.ts';
import type { AnyRecord, Where } from './sight.ts';
import { hostOf, NOTHING } from './standing-of.ts';
import type { Gap, Placing, StandingFor } from './standing.ts';

interface Held {
	readonly record: AnyRecord & { readonly archived: boolean };
	readonly place?: typeof Place.Type;
}

export interface Neighbours {
	readonly id: string;
	readonly after: string | null;
	readonly before: string | null;
}

const BY_PLACE = { by: LIST_PLACE, descending: false };

const heldIn = (state: unknown) =>
	typeof state === 'object' && state !== null && 'record' in state ? (state as Held) : undefined;

export const gapOf =
	({ aggregate, shown, holds, ordering: { within } }: Placing): StandingFor =>
	(person, input) =>
		Effect.gen(function* () {
			const { id, after, before } = input as unknown as Neighbours;
			const named = [after, before].filter((each) => each !== null);
			const changed = { ...NOTHING, gap: null };
			if (named.length === 0 || named.includes(id) || after === before) return changed;
			const own = aggregate();
			const listed =
				listedFor(shown) ??
				refuse(
					`${own.aggregateName} is ordered, and no resource shows its records. Make one with Records.Resource`
				);
			if (within !== null && mayHide(listed.resource(), person)(within)) return changed;
			const host = yield* hostOf(own);
			const states = new Map(
				yield* Effect.forEach(
					named,
					(each) => Effect.map(host.get(each), (state) => [each, state] as const),
					{ concurrency: 2 }
				)
			);
			const isOpen = named.every((each) => {
				const state = states.get(each);
				return isShownTo(holds, person, listed, state) && !heldIn(state)?.record.archived;
			});
			if (!isOpen) return changed;

			const rows = yield* openPlaces(listed);
			const placeKept = (each: string) => placeIn(within, heldIn(states.get(each)) ?? {});
			const unplaced = named.filter((each) => placeKept(each) === null);
			const made =
				unplaced.length === 0 ? [] : yield* rows.all({ where: { id: { in: unplaced } } as Where });
			const parentOf = (record?: AnyRecord) =>
				within === null || !record ? null : String(record[within] ?? '');
			const placeOf = (each: string | null) => {
				if (each === null) return null;
				const kept = placeKept(each);
				if (kept !== null) return kept;
				const row = made.find((row) => row.id === each);
				return parentOf(row) === parentOf(heldIn(states.get(each))?.record)
					? ((row?.[LIST_PLACE] ?? null) as string | null)
					: null;
			};
			const [above, below] = [placeOf(after), placeOf(before)];
			const parents = new Set(named.map((each) => parentOf(heldIn(states.get(each))?.record)));
			const [parent = null] = parents;
			const isKnown = named.every((each) => placeOf(each) !== null);
			if (!isKnown || parents.size > 1) return changed;
			if (above !== null && below !== null && above >= below) return changed;

			const [edge = ''] = named;
			const cursor = print(positionOf(placeOf(edge), edge));
			const { entries } = yield* Effect.orDie(
				rows.page(
					{
						where: {
							AND: [
								{ id: { notIn: [id] } },
								...(within === null
									? []
									: [{ [within]: heldIn(states.get(edge))?.record[within] ?? null } as Where])
							]
						}
					},
					BY_PLACE,
					after === null ? { before: cursor } : cursor,
					1
				)
			);
			const [neighbour] = entries;
			const beside = neighbour ? (cellOf(neighbour, LIST_PLACE) as string | null) : null;
			const next = [beside, below].filter((each) => each !== null).toSorted()[0] ?? null;
			const gap: Gap =
				after === null
					? { previous: beside, next: below, parent }
					: { previous: above, next, parent };
			return { ...NOTHING, gap };
		});

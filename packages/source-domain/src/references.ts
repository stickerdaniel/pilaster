import { matches } from '@alchemy.run/domain/Filter';
import * as Effect from 'effect/Effect';
import { deletedIn } from './deletion.ts';
import type { Listed } from './origin.ts';
import type { Holds } from './named.ts';
import { ReferenceRefused } from './refusals.ts';
import { nothing, rowsFor, seesAll, type Where } from './sight.ts';

export const shownTo = (holds: Holds, person: unknown, { origin, resource }: Listed): Where =>
	holds(person as never)(resource().right.record) ? rowsFor(origin.sighted, person) : nothing;

export const offeredTo = (holds: Holds, person: unknown, target: Listed): Where => ({
	AND: [shownTo(holds, person, target), target.origin.choosable]
});

const isAmong = (where: Where, { origin }: Listed, state: unknown) => {
	const record = origin.storedIn(state);
	return record !== null && matches(where, record);
};

export const isShownTo = (holds: Holds, person: unknown, target: Listed, state: unknown) =>
	isAmong(shownTo(holds, person, target), target, state);

export const seesDeletion = (
	holds: Holds,
	person: unknown,
	{ origin, resource }: Listed,
	by: string
) =>
	holds(person as never)(resource().right.record) &&
	(seesAll(origin.sighted, person) || (person as { readonly id: string }).id === by);

const isDeletedFor = (holds: Holds, person: unknown, target: Listed, state: unknown) => {
	const deleted = deletedIn(state);
	return deleted !== undefined && seesDeletion(holds, person, target, deleted.by);
};

export interface Chosen {
	readonly field: string;
	readonly target: Listed;
	readonly id: string;
	readonly state: unknown;
	readonly isHeld?: boolean;
	readonly isRemoved?: boolean;
}

export const checkChosen = (holds: Holds, person: unknown, chosen: readonly Chosen[]) => {
	const refused = chosen.filter(({ target, state, isHeld, isRemoved }) => {
		if (isHeld && isRemoved && isDeletedFor(holds, person, target, state)) return false;
		const among = isHeld || isRemoved ? shownTo : offeredTo;
		return !isAmong(among(holds, person, target), target, state);
	});
	return refused.length === 0
		? Effect.void
		: new ReferenceRefused({
				chosen: refused.map(({ field, id, isRemoved = false }) => ({
					field,
					id,
					...(isRemoved && { isRemoved })
				}))
			});
};

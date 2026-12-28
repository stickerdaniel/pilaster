import { matches } from '@alchemy.run/domain/Filter';
import * as Effect from 'effect/Effect';
import type { Right } from '#repo/core/internal';
import type { Listed } from './origin.ts';
import { ReferenceRefused } from './refusals.ts';
import { nothing, rowsFor, type Where } from './sight.ts';

export type Holds = (person: never) => (right: Right) => boolean;

export const shownTo = (holds: Holds, person: unknown, { origin, resource }: Listed): Where =>
	holds(person as never)(resource().right.record) ? rowsFor(origin.sighted, person) : nothing;

export const offeredTo = (holds: Holds, person: unknown, target: Listed): Where => ({
	AND: [shownTo(holds, person, target), target.origin.choosable]
});

export interface Chosen {
	readonly field: string;
	readonly target: Listed;
	readonly id: string;
	readonly state: unknown;
	readonly isHeld?: boolean;
}

export const isAmong = (where: Where, { origin }: Listed, state: unknown) => {
	const record = origin.storedIn(state);
	return record !== null && matches(where, record);
};

export const checkChosen = (holds: Holds, person: unknown, chosen: readonly Chosen[]) => {
	const refused = chosen.filter(({ target, state, isHeld }) => {
		const among = isHeld ? shownTo : offeredTo;
		return !isAmong(among(holds, person, target), target, state);
	});
	return refused.length === 0
		? Effect.void
		: new ReferenceRefused({ chosen: refused.map(({ field, id }) => ({ field, id })) });
};

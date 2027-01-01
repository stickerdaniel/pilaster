import { matches } from '@alchemy.run/domain/Filter';
import type * as Domain from '@alchemy.run/domain';

export const answersIn = (wanted: unknown) => {
	const takes = (at: boolean) => matches({ at: wanted } as Domain.Filter<object>, { at });
	return { yes: takes(true), no: takes(false) };
};

interface Asking {
	readonly asked?: ReadonlyArray<{ readonly has: object }>;
	readonly search?: { readonly refers: Readonly<Record<string, object>> };
}

export const asksOthers = ({ asked = [], search }: Asking) =>
	asked.some(({ has }) => Object.keys(has).length > 0) ||
	Object.values(search?.refers ?? {}).some((referred) => 'table' in referred);

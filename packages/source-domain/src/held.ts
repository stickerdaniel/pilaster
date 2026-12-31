import { matches } from '@alchemy.run/domain/Filter';
import type * as Domain from '@alchemy.run/domain';

type AnyWhere = Domain.Filter<unknown>;

export const answersIn = (wanted: unknown) => {
	const takes = (at: boolean) => matches({ at: wanted } as Domain.Filter<object>, { at });
	return { yes: takes(true), no: takes(false) };
};

const partsOf = ({ AND = [], OR = [], NOT, ...fields }: AnyWhere) => ({
	among: AND,
	either: OR,
	not: NOT,
	names: Object.keys(fields)
});

const sizeOf = (where: AnyWhere): number => {
	const { among, either, not, names } = partsOf(where);
	return [...among, ...either, ...(not ? [not] : [])].reduce(
		(size, each) => size + sizeOf(each),
		names.length
	);
};

const isBranched = (where: AnyWhere, has: object, inBranch = false): boolean => {
	const { among, either, not, names } = partsOf(where);
	return (
		(inBranch && names.some((name) => Object.hasOwn(has, name))) ||
		among.some((each) => isBranched(each, has, inBranch)) ||
		either.some((each) => isBranched(each, has, inBranch || either.length > 1)) ||
		(not !== undefined && isBranched(not, has, inBranch || sizeOf(not) > 1))
	);
};

interface Asking {
	readonly asked?: ReadonlyArray<{ readonly where: object; readonly has: object }>;
}

export const asksInBranch = ({ asked = [] }: Asking) =>
	asked.some(({ where, has }) => isBranched(where, has));

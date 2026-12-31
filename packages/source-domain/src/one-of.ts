import { isPresent, isSpan, type Contains, type Present, type When } from '#repo/core/internal';
import { isTimed, rangeOf, type Timed } from './moments.ts';
import type { Selection } from './store.ts';

type Asked = { readonly [field in string]?: readonly unknown[] | undefined };

type CellOf<Value> = string extends Value
	? Exclude<Value, Present>
	: [When] extends [Value]
		? number | Extract<Value, null>
		: [Contains] extends [Value]
			? string
			: Exclude<Value, Present>;

type RowOf<A extends Asked> = { readonly [F in keyof A]-?: CellOf<NonNullable<A[F]>[number]> };

const isContains = (value: unknown): value is Contains =>
	typeof value === 'object' && value !== null && 'contains' in value;

export const oneOf = <const A extends Asked>(asked: A, now?: number): Selection<RowOf<A>> => {
	const given = Object.entries<readonly unknown[] | undefined>(asked).flatMap(([field, values]) =>
		values ? [[field, values] as const] : []
	);
	const isRange = (value: unknown): value is Timed =>
		isSpan(value) || (now !== undefined && isTimed(value));
	const isText = ([, values]: (typeof given)[number]) => values.some(isContains);
	const where = {
		AND: given
			.filter((each) => !isText(each))
			.map(([field, values]) => ({
				OR: [
					{
						[field]: {
							in: values.filter((value) => value !== null && !isPresent(value) && !isRange(value))
						}
					},
					...values.filter(isRange).map((value) => ({ [field]: rangeOf(value, now ?? 0) })),
					...(values.includes(null) ? [{ [field]: null }, { [field]: '' }] : []),
					...(values.some(isPresent)
						? [{ AND: [{ [field]: { not: null } }, { [field]: { not: '' } }] }]
						: [])
				]
			}))
	};
	return {
		where,
		contains: Object.fromEntries(given.filter(isText))
	} as unknown as Selection<RowOf<A>>;
};

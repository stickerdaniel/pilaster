import { isSpan, isWhen, rangeOf, type Contains, type Span, type When } from '#repo/core/internal';
import type { Selection } from './store.ts';

type Asked = { readonly [field in string]?: readonly unknown[] | undefined };

type CellOf<Value> = string extends Value
	? Value
	: [When] extends [Value]
		? number | Extract<Value, null>
		: [Contains] extends [Value]
			? string
			: Value;

type RowOf<A extends Asked> = { readonly [F in keyof A]-?: CellOf<NonNullable<A[F]>[number]> };

const isContains = (value: unknown): value is Contains =>
	typeof value === 'object' && value !== null && 'contains' in value;

export const oneOf = <const A extends Asked>(asked: A, now?: number): Selection<RowOf<A>> => {
	const given = Object.entries<readonly unknown[] | undefined>(asked).flatMap(([field, values]) =>
		values ? [[field, values] as const] : []
	);
	const isTimed = (value: unknown): value is When | Span<number> =>
		isSpan(value) || (now !== undefined && isWhen(value));
	const isText = ([, values]: (typeof given)[number]) => values.some(isContains);
	const where = {
		AND: given
			.filter((each) => !isText(each))
			.map(([field, values]) => ({
				OR: [
					{ [field]: { in: values.filter((value) => value !== null && !isTimed(value)) } },
					...values.filter(isTimed).map((value) => ({ [field]: rangeOf(value, now ?? 0) })),
					...(values.includes(null) ? [{ [field]: null }, { [field]: '' }] : [])
				]
			}))
	};
	return {
		where,
		contains: Object.fromEntries(given.filter(isText))
	} as unknown as Selection<RowOf<A>>;
};

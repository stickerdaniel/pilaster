import { isSpan, rangeOf, type Contains, type Span, type When } from '#repo/core/internal';
import type { Selection } from './store.ts';

type Asked = { readonly [field in string]?: readonly unknown[] | undefined };

type CellOf<Value> = string extends Value
	? Value
	: [When] extends [Value]
		? number | Extract<Value, null>
		: Value extends Contains | Span<string>
			? string
			: Value;

type RowOf<A extends Asked> = { readonly [F in keyof A]-?: CellOf<NonNullable<A[F]>[number]> };

const isContains = (value: unknown): value is Contains =>
	typeof value === 'object' && value !== null && 'contains' in value;

export const oneOf = <const A extends Asked>(asked: A): Selection<RowOf<A>> => {
	const given = Object.entries<readonly unknown[] | undefined>(asked).flatMap(([field, values]) =>
		values ? [[field, values] as const] : []
	);
	const isText = ([, values]: (typeof given)[number]) => values.some(isContains);
	const where = {
		AND: given
			.filter((each) => !isText(each))
			.map(([field, values]) => {
				const spans = values.filter(isSpan);
				const plain = values.filter((value) => value !== null && !isSpan(value));
				const some = [
					...(plain.length > 0 || values.length === 0 ? [{ [field]: { in: plain } }] : []),
					...spans.map((span) => ({ [field]: rangeOf(span, 0) })),
					...(values.includes(null) ? [{ [field]: null }, { [field]: '' }] : [])
				];
				return some.length === 1 ? some[0] : { OR: some };
			})
	};
	return {
		where,
		contains: Object.fromEntries(given.filter(isText))
	} as unknown as Selection<RowOf<A>>;
};

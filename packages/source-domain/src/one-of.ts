import type * as Domain from '@alchemy.run/domain';

type Asked = { readonly [field in string]?: readonly unknown[] | undefined };

type RowOf<A extends Asked> = { readonly [F in keyof A]-?: NonNullable<A[F]>[number] };

export const oneOf = <const A extends Asked>(asked: A) =>
	({
		AND: Object.entries<readonly unknown[] | undefined>(asked).flatMap(([field, values]) => {
			if (!values) return [];
			const given = { [field]: { in: values.filter((value) => value !== null) } };
			return [values.includes(null) ? { OR: [given, { [field]: null }] } : given];
		})
	}) as unknown as Domain.Filter<RowOf<A>>;

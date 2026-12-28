import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { present } from './ast.ts';
import { acceptsNull } from './field.ts';
import type { ListedIn, RecordOf, ReferenceOf } from './record.ts';
import { filterableIn, filterValueOf, type AnyResource } from './resource.ts';

export const PageSize = Schema.Literals([5, 25, 50, 100]);
export type PageSize = typeof PageSize.Type;

export const PAGE_SIZES = [25, 50, 100] as const satisfies readonly PageSize[];

type FilterOf<R extends AnyResource> = R['filters'][number];
type FilterableOf<R extends AnyResource> = FilterOf<R> | ReferenceOf<R['schema']>;
type Held<R extends AnyResource, Field> = RecordOf<R['schema']>[Field &
	keyof RecordOf<R['schema']>];
type FilterValue<R extends AnyResource, Filter> = Filter extends keyof R['filterAs']
	? Extract<R['filterAs'][Filter], Schema.Constraint>['Type'] | Extract<Held<R, Filter>, null>
	: [ListedIn<R['schema'], Filter>] extends [never]
		? Exclude<Held<R, Filter>, undefined>
		: ListedIn<R['schema'], Filter>[number] | null;
type FilterSchema<R extends AnyResource, Filter extends string> = Filter extends keyof R['filterAs']
	? Extract<R['filterAs'][Filter], Schema.Constraint>
	: [ListedIn<R['schema'], Filter>] extends [never]
		? R['schema']['fields'][Filter]
		: Schema.NullOr<Schema.Codec<ListedIn<R['schema'], Filter>[number], string>>;
type Plain = string | number | boolean | null | undefined;
type PlainIn<Values, Field> = Field extends keyof Values
	? Values[Field] extends Plain
		? Field
		: never
	: never;
type ListOf<S> = S extends unknown
	? {
			[F in ReferenceOf<S>]: [ListedIn<S, F>] extends [never] ? never : F;
		}[ReferenceOf<S>]
	: never;
export type PartOf<R extends AnyResource> =
	| (string extends keyof R['filterAs']
			? FilterOf<R>
			: PlainIn<RecordOf<R['schema']>, Exclude<FilterOf<R>, keyof R['filterAs']>>)
	| Exclude<ReferenceOf<R['schema']>, ListOf<R['schema']>>;
type SortOf<R extends AnyResource> = R['sorts'][number];
type Order<R extends AnyResource> = `${SortOf<R>}.${'asc' | 'desc'}`;

type FilterOfSchema<S extends Schema.Constraint> = Schema.optional<Schema.$Array<S>>;

export const filterOf = <S extends Schema.Constraint>(schema: S): FilterOfSchema<S> =>
	Schema.optional(Schema.Array(schema));

type Defaulted<Value extends string | number> = Schema.withDecodingDefaultKey<
	Schema.Literals<readonly Value[]>
>;

export type AddressFields<R extends AnyResource> = {
	readonly search: Schema.withDecodingDefaultKey<Schema.String>;
	readonly sort: Defaulted<Order<R>>;
	readonly page: Schema.withDecodingDefaultKey<Schema.Int>;
	readonly page_size: Defaulted<PageSize>;
	readonly cursor: Schema.optional<Schema.String>;
} & {
	readonly [Filter in FilterableOf<R>]: FilterOfSchema<FilterSchema<R, Filter>>;
};

export type Address<R extends AnyResource> = {
	readonly search: string;
	readonly sort: Order<R>;
	readonly page: number;
	readonly page_size: PageSize;
	readonly cursor?: string | undefined;
} & Filtered<R>['filters'];

export interface Filtered<R extends AnyResource> {
	readonly search: string;
	readonly filters: {
		readonly [Filter in FilterableOf<R>]?: ReadonlyArray<FilterValue<R, Filter>>;
	};
}

export interface Listing<R extends AnyResource> extends Filtered<R> {
	readonly sort: { readonly by: SortOf<R>; readonly descending: boolean };
	readonly take: PageSize;
}

const defaulted = <S extends Schema.Constraint>(schema: S, value: S['Encoded']) =>
	Schema.withDecodingDefaultKey<S>(Effect.succeed(value))(schema);

const isGiven = Schema.refine((value: unknown): value is NonNullable<unknown> => value !== null);

const NoValue = Schema.Literal('').pipe(
	Schema.decodeTo(Schema.Null, {
		decode: SchemaGetter.transform(() => null),
		encode: SchemaGetter.transform(() => '' as const)
	})
);

const inAddress = (value: Schema.Constraint) =>
	acceptsNull(value) ? Schema.Union([NoValue, isGiven(Schema.make(present(value.ast)))]) : value;

export const addressFields = <R extends AnyResource>(
	resource: R,
	sizes: readonly PageSize[] = PAGE_SIZES
): AddressFields<R> => {
	const { search, sorts } = resource;
	const orders = sorts.flatMap((field) => [`${field}.asc`, `${field}.desc`]);
	return {
		search: defaulted(search.length > 0 ? Schema.String : Schema.Literal(''), ''),
		...Object.fromEntries(
			filterableIn(resource).map((field) => [
				field,
				filterOf(inAddress(filterValueOf(resource, field)))
			])
		),
		sort: defaulted(Schema.Literals(orders), orders[0] ?? ''),
		page: defaulted(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), 1),
		page_size: defaulted(Schema.Literals(sizes), sizes[0] ?? 25),
		cursor: Schema.optional(Schema.String)
	} as unknown as AddressFields<R>;
};

export const listingOf = <R extends AnyResource>(resource: R, address: Address<R>): Listing<R> => {
	const { search, sorts } = resource;
	const filterable = filterableIn(resource);
	const [by, order] = address.sort.split('.');
	const known = sorts.find((field) => field === by);
	return {
		search: search.length > 0 ? address.search.trim() : '',
		filters: Object.fromEntries(
			Object.entries(address).flatMap(([key, values]) =>
				filterable.includes(key) && Array.isArray(values) ? [[key, [...new Set(values)]]] : []
			)
		) as unknown as Listing<R>['filters'],
		sort: {
			by: (known ?? sorts[0]) as SortOf<R>,
			descending: known !== undefined && order === 'desc'
		},
		take: address.page_size
	};
};

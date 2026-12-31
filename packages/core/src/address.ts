import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as SchemaGetter from 'effect/SchemaGetter';
import { acceptsNull, present } from './ast.ts';
import { isSpan, momentsOf, type AskedTime, type NarrowedField } from './filter.ts';
import { isNamed, ownTimeZone, type During, type Recent } from './period.ts';
import type { ListedIn, RecordOf, ReferenceOf } from './record.ts';
import {
	filterableIn,
	filterValueOf,
	narrowingIn,
	SAVED_VIEW,
	startOrder,
	type AnyResource
} from './resource.ts';

export const PageSize = Schema.Literals([5, 25, 50, 100]);
export type PageSize = typeof PageSize.Type;

export const PAGE_SIZES = [25, 50, 100] as const satisfies readonly PageSize[];
export const USUAL_SIZE = PAGE_SIZES[0];
export const ALL_ROWS = 10_000;
export const SIZES = [...PAGE_SIZES, ALL_ROWS] as const;
export const MOST_AT_A_TIME = 100 satisfies PageSize;

type SizeAsked = PageSize | typeof ALL_ROWS;

type FilterOf<R extends AnyResource> = R['filters'][number];
type FilterableOf<R extends AnyResource> = FilterOf<R> | ReferenceOf<R['schema']>;
type Held<R extends AnyResource, Field> = RecordOf<R['schema']>[Field &
	keyof RecordOf<R['schema']>];
type FilterValue<R extends AnyResource, Filter, Time = During> = Filter extends keyof R['filterAs']
	? Extract<R['filterAs'][Filter], Schema.Constraint>['Type'] | Extract<Held<R, Filter>, null>
	: Filter extends ReferenceOf<R['schema']>
		? [ListedIn<R['schema'], Filter>] extends [never]
			? Exclude<Held<R, Filter>, undefined>
			: ListedIn<R['schema'], Filter>[number] | null
		: NarrowedField<R['schema']['fields'][Filter & string], Held<R, Filter>, Time>;
type CalendarOf<R extends AnyResource> = NonNullable<R['calendar']>;
type FiltersOf<
	R extends AnyResource,
	Time = During,
	Filterable extends string = FilterableOf<R>
> = {
	readonly [Filter in Filterable]?: ReadonlyArray<FilterValue<R, Filter, Time>>;
};
export type AskedFilters<R extends AnyResource> = FiltersOf<R, AskedTime>;
export type PeriodIn<R extends AnyResource> = {
	[Filter in FilterOf<R>]: string extends FilterValue<R, Filter>
		? never
		: Recent extends FilterValue<R, Filter>
			? Filter
			: never;
}[FilterOf<R>];
type Plain = string | boolean | null | undefined;
type PlainIn<Values, Field> = Field extends keyof Values
	? Values[Field] extends Plain
		? Field
		: never
	: never;
export type ListOf<S> = S extends unknown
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

type Defaulted<Value extends string | number> = Schema.withDecodingDefaultKey<
	Schema.Literals<readonly Value[]>
>;

export type AddressFields<R extends AnyResource> = {
	readonly search: Schema.withDecodingDefaultKey<Schema.String>;
	readonly sort: Schema.optional<Schema.Literals<ReadonlyArray<Order<R>>>>;
	readonly page: Schema.withDecodingDefaultKey<Schema.Int>;
	readonly page_size: Defaulted<PageSize> | Schema.optional<Schema.Literals<readonly SizeAsked[]>>;
	readonly cursor: Schema.optional<Schema.String>;
	readonly saved_view?: Schema.optional<Schema.String>;
} & {
	readonly [Filter in FilterableOf<R>]: Schema.optional<
		Schema.$Array<Schema.Codec<FilterValue<R, Filter, AskedTime>, string>>
	>;
};

export type Address<R extends AnyResource> = {
	readonly search: string;
	readonly sort?: Order<R> | undefined;
	readonly page: number;
	readonly page_size?: SizeAsked | undefined;
	readonly cursor?: string | undefined;
	readonly saved_view?: string | undefined;
} & AskedFilters<R>;

export interface Filtered<R extends AnyResource> {
	readonly search: string;
	readonly filters: FiltersOf<R, During, FilterableOf<R> | CalendarOf<R>['asks'][number]>;
	readonly lens?: string;
}

export interface Counting<R extends AnyResource> extends Filtered<R> {
	readonly except?: readonly string[];
}

export interface Listing<R extends AnyResource> extends Filtered<R> {
	readonly sort: {
		readonly by: SortOf<R> | CalendarOf<R>['end'];
		readonly descending: boolean;
	};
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
	sizes?: readonly PageSize[]
): AddressFields<R> => {
	const { search, sorts } = resource;
	const orders = sorts.flatMap((field) => [`${field}.asc`, `${field}.desc`]);
	return {
		search: defaulted(search.length > 0 ? Schema.String : Schema.Literal(''), ''),
		...Object.fromEntries(
			filterableIn(resource).map((field) => [
				field,
				Schema.optional(Schema.Array(inAddress(filterValueOf(resource, field, 'written'))))
			])
		),
		sort: Schema.optional(Schema.Literals(orders)),
		page: defaulted(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), 1),
		page_size: sizes
			? defaulted(Schema.Literals(sizes), sizes[0] ?? USUAL_SIZE)
			: Schema.optional(Schema.Literals(SIZES)),
		cursor: Schema.optional(Schema.String),
		...(!sizes && { [SAVED_VIEW]: Schema.optional(Schema.String) })
	} as unknown as AddressFields<R>;
};

type Values = Readonly<Record<string, readonly unknown[] | undefined>>;

const once = (values: readonly unknown[]) => [
	...new Map(values.map((value) => [JSON.stringify(value), value])).values()
];

export const askedIn = (resource: AnyResource, address: object) => {
	const filterable = filterableIn(resource);
	return Object.fromEntries(
		Object.entries(address).flatMap(([key, values]) =>
			filterable.includes(key) && Array.isArray(values) ? [[key, once(values)] as const] : []
		)
	);
};

const sentTime = (value: unknown) => {
	if (isNamed(value)) return { during: value, zone: ownTimeZone() };
	return isSpan(value) ? momentsOf(value) : value;
};

export const sentAs = <R extends AnyResource>(resource: R, asked: Values) =>
	Object.fromEntries(
		Object.entries(asked).map(([field, values]) => [
			field,
			narrowingIn(resource, field) === 'time' ? values?.map(sentTime) : values
		])
	) as unknown as Filtered<R>['filters'];

export const listingOf = <R extends AnyResource>(
	resource: R,
	address: Address<R>,
	fixed: Values = {}
): Listing<R> => {
	const { search, sorts, lens } = resource;
	const [by, order] = address.sort?.split('.') ?? [];
	const known = sorts.find((field) => field === by);
	const filters = { ...sentAs(resource, askedIn(resource, address)), ...fixed };
	return {
		search: search.length > 0 ? address.search.trim() : '',
		filters,
		...(lens && { lens: lens.lensId }),
		sort: (known
			? { by: known, descending: order === 'desc' }
			: startOrder(resource, filters)) as Listing<R>['sort'],
		take: Math.min(address.page_size ?? USUAL_SIZE, MOST_AT_A_TIME) as PageSize
	};
};

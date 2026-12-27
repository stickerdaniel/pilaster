import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { RecordOf, ReferenceOf } from './record.ts';
import { filterableIn, filterSchemaOf, type AnyResource } from './resource.ts';

export const PageSize = Schema.Literals([5, 25, 50, 100]);
export type PageSize = typeof PageSize.Type;

export const PAGE_SIZES = [25, 50, 100] as const satisfies readonly PageSize[];

type FilterOf<R extends AnyResource> = R['filters'][number];
type FilterableOf<R extends AnyResource> = FilterOf<R> | ReferenceOf<R['schema']>;
type FilterValue<R extends AnyResource, Filter> = Filter extends keyof R['filterAs']
	? Extract<R['filterAs'][Filter], Schema.Constraint>['Type']
	: Exclude<RecordOf<R['schema']>[Filter & keyof RecordOf<R['schema']>], null>;
type FilterSchema<R extends AnyResource, Filter extends string> = Filter extends keyof R['filterAs']
	? Extract<R['filterAs'][Filter], Schema.Constraint>
	: R['schema']['fields'][Filter];
type Plain = string | number | boolean | null | undefined;
type PlainIn<Values, Field> = Field extends keyof Values
	? Values[Field] extends Plain
		? Field
		: never
	: never;
export type PartOf<R extends AnyResource> =
	| (string extends keyof R['filterAs']
			? FilterOf<R>
			: PlainIn<RecordOf<R['schema']>, Exclude<FilterOf<R>, keyof R['filterAs']>>)
	| ReferenceOf<R['schema']>;
type SortOf<R extends AnyResource> = R['sorts'][number];
type Order<R extends AnyResource> = `${SortOf<R>}.${'asc' | 'desc'}`;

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
	readonly [Filter in FilterableOf<R>]: Schema.optional<FilterSchema<R, Filter>>;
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
		readonly [Filter in FilterableOf<R>]?: FilterValue<R, Filter>;
	};
}

export interface Listing<R extends AnyResource> extends Filtered<R> {
	readonly sort: { readonly by: SortOf<R>; readonly descending: boolean };
	readonly take: PageSize;
}

const defaulted = <S extends Schema.Constraint>(schema: S, value: S['Encoded']) =>
	Schema.withDecodingDefaultKey<S>(Effect.succeed(value))(schema);

const isGiven = Schema.refine((value: unknown): value is NonNullable<unknown> => value !== null);

const givenOf = (resource: AnyResource, field: string) => {
	const schema = filterSchemaOf(resource, field);
	return field in resource.filterAs ? schema : isGiven(schema);
};

export const addressFields = <R extends AnyResource>(
	resource: R,
	sizes: readonly PageSize[] = PAGE_SIZES
): AddressFields<R> => {
	const { search, sorts } = resource;
	const orders = sorts.flatMap((field) => [`${field}.asc`, `${field}.desc`]);
	return {
		search: defaulted(search.length > 0 ? Schema.String : Schema.Literal(''), ''),
		...Object.fromEntries(
			filterableIn(resource).map((field) => [field, Schema.optional(givenOf(resource, field))])
		),
		sort: defaulted(Schema.Literals(orders), orders[0] ?? ''),
		page: defaulted(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), 1),
		page_size: defaulted(Schema.Literals(sizes), sizes[0] ?? 25),
		cursor: Schema.optional(Schema.String)
	} as unknown as AddressFields<R>;
};

const codecsOf = (resource: AnyResource) =>
	Object.entries<Schema.Constraint>(addressFields(resource)).map(([key, field]) => {
		const struct = Schema.Struct({ [key]: field });
		const codec = Schema.toCodecStringTree(struct) as unknown as Schema.Codec<object, unknown>;
		return { key, decode: Schema.decodeUnknownOption(codec), encode: Schema.encodeSync(codec) };
	});

export const decodeAddress = <R extends AnyResource>(resource: R, query: string): Address<R> => {
	const given = new URLSearchParams(query);
	return Object.assign(
		{},
		...codecsOf(resource).map(({ key, decode }) => {
			const [value, ...repeated] = given.getAll(key);
			const read = value === undefined || repeated.length > 0 ? {} : { [key]: value };
			return Option.getOrElse(decode(read), () => Option.getOrElse(decode({}), () => ({})));
		})
	);
};

export const encodeAddress = <R extends AnyResource>(resource: R, address: Address<R>): string => {
	const values = Object.entries(address);
	const query = new URLSearchParams();
	for (const { key, decode, encode } of codecsOf(resource)) {
		const print = (value: object) => new Map(Object.entries(encode(value) as object)).get(key);
		const printed = print(Object.fromEntries(values.filter(([name]) => name === key)));
		const usual = Option.map(decode({}), print);
		if (typeof printed === 'string' && !Option.contains(usual, printed)) query.set(key, printed);
	}
	return query.toString();
};

export const listingOf = <R extends AnyResource>(resource: R, address: Address<R>): Listing<R> => {
	const { search, sorts } = resource;
	const filterable = filterableIn(resource);
	const [by, order] = address.sort.split('.');
	const known = sorts.find((field) => field === by);
	return {
		search: search.length > 0 ? address.search.trim() : '',
		filters: Object.fromEntries(
			Object.entries(address).filter(
				([key, value]) => filterable.includes(key) && value !== undefined
			)
		) as Listing<R>['filters'],
		sort: {
			by: (known ?? sorts[0]) as SortOf<R>,
			descending: known !== undefined && order === 'desc'
		},
		take: address.page_size
	};
};

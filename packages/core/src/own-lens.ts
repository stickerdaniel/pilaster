import * as Schema from 'effect/Schema';
import type * as Context from 'effect/Context';
import * as Struct from 'effect/Struct';
import type { AnyAction } from './action.ts';
import type { ListOf } from './address.ts';
import { declare, refuse, type Mistake } from './declare.ts';
import { targetOf } from './field.ts';
import type { AnyLens, LensWords } from './lens.ts';
import type { FieldOf, RecordSchema, ReferenceOf } from './record.ts';
import { Resource, type AnyResource } from './resource.ts';
import { checkCarries, type Carries, type Query, type Right } from './right.ts';
import { sourceServiceOf, type Source, type SourceOf } from './source.ts';
import { nounOf, wordsOf, type Noun } from './words.ts';

export interface LensReads {
	readonly list: Query;
	readonly total: Query;
	readonly lastPage: Query;
}

export interface OwnLens extends LensWords {
	readonly kind: 'OwnLens';
	readonly noun: Noun;
	readonly schema: RecordSchema;
	readonly reads: LensReads;
	readonly record: { readonly of: RecordSchema; readonly by: string };
	readonly list: readonly string[];
	readonly sort: NonNullable<LensWords['sort']>;
	readonly sorts: readonly string[];
	readonly search: boolean;
	readonly filterGroups: AnyResource['filterGroups'];
	readonly Source: Context.Key<SourceOf<string>, LensSource>;
}

export type OwnLensOf<S extends RecordSchema> = OwnLens & {
	readonly record: { readonly of: S };
};

export type LensSource = Pick<Source<AnyResource>, 'list' | 'listAt' | 'total' | 'lastPage'>;

export interface OwnLensClass<
	Name extends string,
	Of extends RecordSchema,
	Page extends Query = Query
> extends OwnLens {
	new (_: never): object;
	readonly lensId: Name;
	readonly reads: Omit<LensReads, 'list'> & { readonly list: Page };
	readonly record: { readonly of: Of; readonly by: string };
	readonly Source: Context.Key<SourceOf<Name>, LensSource>;
}

export type OwnLensIn<R extends AnyResource> = R['lenses'][number] extends infer Each
	? Each extends { readonly kind: 'OwnLens'; readonly lensId: infer Name extends string }
		? string extends Name
			? never
			: Name
		: never
	: never;

const Cursor = Schema.NullOr(Schema.String);

type Partly<S extends RecordSchema> = Schema.Struct<{
	readonly [Field in keyof S['fields']]: Field extends 'id'
		? S['fields'][Field]
		: Schema.optionalKey<S['fields'][Field]>;
}>;

const partly = <S extends RecordSchema>({ fields }: S) =>
	Schema.Struct({
		...Struct.map(fields, Schema.optionalKey),
		id: fields['id'] as S['fields']['id']
	}) as unknown as Partly<S>;

export const LensPage = <S extends RecordSchema>(schema: S) =>
	Schema.Struct({
		entries: Schema.Array(
			Schema.Struct({
				record: partly(schema),
				labels: Schema.Record(Schema.String, Schema.String)
			})
		),
		previous: Cursor,
		before: Cursor,
		next: Cursor
	});

type InputOf<Q> = Q extends { readonly '~input': infer Input } ? Input : unknown;
type AnswerOf<Q> = Q extends { readonly '~result': infer Answer } ? Answer : never;

type Needed<Input> = {
	[Word in keyof Input]-?: Record<never, never> extends Pick<Input, Word> ? never : Word;
}[keyof Input];

interface WordsOf {
	readonly list: 'sort' | 'take' | 'after';
	readonly total: never;
	readonly lastPage: 'sort' | 'take';
}

type FiltersIn<Input> = Input extends { readonly filters?: infer Filters }
	? keyof NonNullable<Filters>
	: never;
type SortsIn<Input> = Input extends { readonly sort: { readonly by: infer By } } ? By : string;

type Untaken<Input, Read extends keyof LensReads, F, O, Searches> =
	| Exclude<WordsOf[Read] | (Searches extends true ? 'search' : never), keyof Input>
	| `the filter ${Exclude<F, FiltersIn<Input>> & string}`
	| (Read extends 'total' ? never : `the sort ${Exclude<O, SortsIn<Input>> & string}`);

type Takes<Q extends Query, Read extends keyof LensReads, F, O, Searches> =
	unknown extends InputOf<Q>
		? unknown
		: [Untaken<InputOf<Q>, Read, F, O, Searches>] extends [never]
			? [Exclude<Needed<InputOf<Q>>, 'search' | 'filters' | 'sort' | 'take' | 'after'>] extends [
					never
				]
				? unknown
				: Mistake<`${Q['queryName']} needs ${Exclude<Needed<InputOf<Q>>, 'search' | 'filters' | 'sort' | 'take' | 'after'> & string}, and a lens sends search, filters, sort, take and after`>
			: Mistake<`${Q['queryName']} does not take ${Untaken<InputOf<Q>, Read, F, O, Searches> & string}`>;

interface Answers<S extends RecordSchema> {
	readonly list: ReturnType<typeof LensPage<S>>['Type'];
	readonly total: number;
	readonly lastPage: string | null;
}

type Fits<Q extends Query, Read extends keyof LensReads, S extends RecordSchema> = [
	AnswerOf<Q>
] extends [Answers<S>[Read]]
	? unknown
	: Mistake<`${Q['queryName']} does not answer ${{
			list: 'Admin.LensPage of the schema';
			total: 'a number';
			lastPage: 'a cursor or null';
		}[Read]}`>;

type EachServes<Q extends LensReads, S extends RecordSchema, R extends Right, F, O, Searches> = {
	readonly [Read in keyof LensReads]: Carries<Q[Read], R> &
		Takes<Q[Read], Read, F, O, Searches> &
		Fits<Q[Read], Read, S>;
};

export const Lens = <
	const Name extends string,
	S extends RecordSchema,
	Of extends RecordSchema,
	Q extends LensReads,
	R extends Right = never,
	F extends FieldOf<S> = never,
	O extends FieldOf<S> = never,
	const Searches extends boolean = false
>(
	lensId: Name,
	options: {
		readonly schema: S;
		readonly reads: Q & EachServes<Q, S, R, F, O, Searches>;
		readonly right?: R;
		readonly record: {
			readonly of: Of;
			readonly by: Exclude<ReferenceOf<S, NoInfer<Of>>, ListOf<S>>;
		};
		readonly title?: string;
		readonly help?: string;
		readonly noun?: Noun;
		readonly list: ReadonlyArray<FieldOf<S>>;
		readonly sort: { readonly by: O; readonly descending?: boolean };
		readonly sorts?: readonly O[];
		readonly search?: Searches;
		readonly filters?: readonly F[];
		readonly filterGroups?: { readonly [title: string]: ReadonlyArray<NoInfer<F>> };
		readonly actions?: ReadonlyArray<AnyAction & { readonly on: NoInfer<Of> | undefined }>;
		readonly waits?: boolean;
	}
): OwnLensClass<Name, Of, Q['list']> => {
	const { by } = options.record;
	return declare({
		title: wordsOf(lensId),
		noun: nounOf(lensId),
		help: undefined,
		right: undefined,
		sorts: [],
		search: false,
		filters: [],
		filterGroups: {},
		actions: undefined,
		waits: false,
		...options,
		list: [by, ...options.list.filter((field) => field !== by)],
		kind: 'OwnLens' as const,
		lensId,
		Source: sourceServiceOf({ resourceName: lensId } as unknown as AnyResource)
	}) as unknown as OwnLensClass<Name, Of, Q['list']>;
};

export const isOwn = (lens: AnyLens): lens is OwnLens => lens.kind === 'OwnLens';

export const rowsOf = (whole: AnyResource, lens: OwnLens): AnyResource => {
	const { lensId, noun, schema, reads, record, list, sort, sorts, filters, filterGroups, search } =
		lens;
	const isReference = (field: string) => targetOf(schema.fields[field]) !== undefined;
	const rows: AnyResource = Resource(lensId, {
		noun,
		schema,
		right: whole.right,
		reads: { ...reads, record: whole.reads.record },
		title: record.by,
		search: search ? [record.by] : [],
		filters: filters.filter((field) => !isReference(field)),
		filterGroups,
		sorts: [...new Set([sort.by, ...sorts])],
		list,
		detail: list,
		inMenu: false,
		inSearch: false
	} as never);
	return Object.assign(rows, { lens });
};

export const checkOffered = (
	{ resourceName, actions }: AnyResource,
	{ lensId, actions: offered = [] }: Pick<LensWords, 'lensId' | 'actions'>
) => {
	const stranger = offered.find(
		({ actionName }) => !actions.some((action) => action.actionName === actionName)
	);
	if (stranger)
		refuse(
			`The lens ${lensId} offers ${stranger.actionName}, which is no action of ${resourceName}. Add it to the actions of the resource`
		);
};

export const checkLensRights = ({ right }: AnyResource, { reads, ...lens }: OwnLens) => {
	for (const needed of [right.list, right.record, ...(lens.right ? [lens.right] : [])])
		for (const query of [reads.list, reads.total, reads.lastPage]) checkCarries(query, needed);
};

export const checkOwnLens = (whole: AnyResource, lens: OwnLens) => {
	const { resourceName, schema } = whole;
	const { lensId, record } = lens;
	if (record.of !== schema || targetOf(lens.schema.fields[record.by]) !== schema)
		refuse(
			`The lens ${lensId} opens the record that ${record.by} refers to, and this is none of ${resourceName}. Add the lens to the resource of that record`
		);
	checkOffered(whole, lens);
};

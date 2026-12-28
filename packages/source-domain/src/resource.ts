import type * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import {
	fieldOf,
	inputNamesOf,
	nounOf,
	refuse,
	Resource,
	When,
	type AnyAction,
	type AnyResource,
	type Counted,
	type EachRefers,
	type FieldOf,
	type Filtered,
	type Found,
	type Link,
	type Listing,
	type ListOn,
	type Mistake,
	type Noun,
	type RecordSchema,
	type ResourceClass,
	type Right,
	type RightPair,
	type RightsOf,
	type Sections
} from '#repo/core/internal';
import { actionsFor, withTexts, type Written } from './actions.ts';
import type { Setup } from './aggregate.ts';
import { unfitMistake } from './fit.ts';
import { kindOf, type Actor } from './flat.ts';
import {
	list,
	offersOf,
	originOf,
	referencesOf,
	tagsIn,
	type From,
	type Origin
} from './origin.ts';
import { filteredBy, queriesOf, viewsOf } from './reads.ts';
import { checkWhole } from './references.ts';
import { RecordUnfit } from './refusals.ts';
import type { Runs, StartsOf } from './run.ts';
import type { MappingOf } from './source.ts';

export type NameIn<O extends From> = O extends { readonly aggregateName: infer N extends string }
	? N
	: O extends { readonly aggregate: { readonly aggregateName: infer N extends string } }
		? N
		: never;

const filteredOf = ({ search, filters }: Filtered<AnyResource>) => ({ search, filters });
const listingOf = ({ sort, take, ...filtered }: Listing<AnyResource>) => ({
	...filteredOf(filtered),
	sort,
	take
});

export type OnMany = 'Archive';
type MadeOf<O, M extends boolean = false> = O extends Written
	? ReturnType<typeof actionsFor<O, M>>
	: undefined;
export type Made<O, Part extends 'create' | 'update'> =
	MadeOf<O> extends { readonly [P in Part]: infer A } ? Extract<A, AnyAction> : undefined;
export type ActionsIn<O, A extends readonly AnyAction[], M extends OnMany = never> =
	MadeOf<O, [M] extends [never] ? false : true> extends {
		readonly archive: infer Archive;
	}
		? readonly [...A, Extract<Archive, AnyAction>]
		: A;
export type FiltersIn<O extends From, F extends string> = O extends Written
	? F | ('archived' & FieldOf<O['schema']>)
	: F;
export type TimesIn<S extends RecordSchema, F extends keyof S['Type']> = {
	readonly [Field in F as number extends S['Type'][Field] ? Field : never]: typeof When;
};

export interface Options<
	O extends From,
	R extends Right | RightPair,
	F extends FieldOf<O['schema']>,
	B extends FieldOf<O['schema']>,
	C extends AnyAction | undefined,
	U extends AnyAction | undefined,
	A extends readonly AnyAction[],
	L extends FieldOf<O['schema']>,
	D extends FieldOf<O['schema']>,
	Ls extends readonly ListOn[],
	Name extends string,
	M extends OnMany
> {
	readonly from: O;
	readonly right: R;
	readonly noun?: Noun;
	readonly title: FieldOf<O['schema']>;
	readonly search?: ReadonlyArray<FieldOf<O['schema']>>;
	readonly filters?: readonly F[];
	readonly sorts?: readonly B[];
	readonly list?: readonly L[];
	readonly detail?: readonly D[];
	readonly sections?: Sections<O['schema']>;
	readonly widths?: { readonly [Field in FieldOf<O['schema']>]?: number };
	readonly group?: string;
	readonly inMenu?: boolean;
	readonly links?: ReadonlyArray<Link<O['schema']>>;
	readonly lists?: Ls & EachRefers<Ls, O['schema'], Name>;
	readonly create?: C;
	readonly update?: U;
	readonly actions?: A;
	readonly onMany?: O extends Written ? readonly M[] : never;
	readonly version?: number;
}

const shownFields = ({ fields }: RecordSchema) => {
	const own = Object.keys(fields).filter(
		(field) => !['id', 'revision', 'archived'].includes(field)
	);
	return { list: own, detail: [...own, 'id'] };
};

const timesIn = (resourceName: string, { fields }: RecordSchema, filters: readonly string[]) =>
	Object.fromEntries(
		filters.flatMap((field) => {
			const schema = fields[field];
			if (!schema || kindOf(schema) !== 'number') return [];
			const { kind, title } = fieldOf(field, schema);
			if (kind !== 'dateTime')
				refuse(
					`The filter ${field} of ${resourceName} is a number. A filter takes a choice, yes or no, or a time: a number with the annotation admin: { kind: 'dateTime' }.`
				);
			return [[field, When.annotate({ title, admin: { kind: 'when' } })]];
		})
	);

const checkUnfit = ({ checks, sighted }: Origin, actions: readonly AnyAction[]) => {
	if (checks.filters.length === 0) return;
	const stores = actions.find(
		({ command }) =>
			inputNamesOf(command).some((input) => input !== 'id' && input in sighted.schema.fields) &&
			!command.rejects.includes(RecordUnfit)
	);
	if (stores) refuse(unfitMistake(stores.command.tag));
};

type RunsAlone<A, Id> = A extends {
	readonly actionName: infer Name extends string;
	readonly command: infer C extends Domain.Command.Any;
	readonly many: true;
}
	? [Exclude<Domain.Command.ContextOf<C>, Id>] extends [never]
		? unknown
		: Mistake<`${Name} runs on many records, and a run knows the person alone. The middleware of its command also provides ${KeyOf<Exclude<Domain.Command.ContextOf<C>, Id>>}: use one that provides the person alone, or leave many out`>
	: unknown;
type KeyOf<Provided> = Provided extends { readonly key: infer Key extends string }
	? Key
	: 'another context';

export const resourceWith =
	<Session extends Right, Asker extends Actor, Id>(
		setup: Setup<Session, Asker>,
		{ startOf }: Pick<Runs, 'startOf'>
	) =>
	<
		const Name extends string,
		const O extends From,
		R extends Right | RightPair,
		F extends FieldOf<O['schema']> = never,
		B extends FieldOf<O['schema']> = 'id' & FieldOf<O['schema']>,
		C extends AnyAction | undefined = Made<O, 'create'>,
		U extends AnyAction | undefined = Made<O, 'update'>,
		const A extends readonly AnyAction[] = readonly [],
		L extends FieldOf<O['schema']> = FieldOf<O['schema']>,
		D extends FieldOf<O['schema']> = FieldOf<O['schema']>,
		const Ls extends readonly ListOn[] = readonly [],
		const M extends OnMany = never
	>(
		resourceName: Name,
		options: Options<O, R, F, B, C, U, A, L, D, Ls, Name, M> & {
			readonly update?: RunsAlone<U, Id>;
			readonly actions?: { readonly [I in keyof A]: RunsAlone<A[I], Id> };
		}
	) => {
		type S = O['schema'];
		type Shown = Pick<
			ResourceClass<
				Name,
				S,
				R,
				AnyResource['reads'],
				FiltersIn<O, F>,
				B,
				C,
				U,
				ActionsIn<O, A, M>,
				Asker,
				L,
				D,
				TimesIn<S, F>
			>,
			keyof AnyResource
		>;
		const { from, right, title, search = [], sorts = [], version = 0 } = options;
		const { schema } = from;
		const noun = options.noun ?? nounOf(resourceName);
		const origin = originOf(from);
		const onMany: readonly OnMany[] = options.onMany ?? [];
		const made = origin.archives
			? actionsFor(from as unknown as Written, noun, onMany.includes('Archive'))
			: undefined;
		const create = withTexts(options.create, noun) ?? made?.create;
		const update = withTexts(options.update, noun) ?? made?.update;
		const own = (options.actions ?? []).map((action) => withTexts(action, noun));
		const actions = [...own, ...(made ? [made.archive] : [])];
		const all = [create, update, ...actions].filter((action) => action !== undefined);
		if (!made) checkUnfit(origin, all);
		for (const action of [update, ...own.filter(({ on }) => on)])
			if (action) checkWhole(action.command, schema);
		const filters = [...new Set([...(options.filters ?? []), ...(made ? ['archived'] : [])])];
		const filterAs = timesIn(resourceName, schema, filters);
		const name = origin.aggregate.aggregateName as NameIn<O>;
		const rights = ('list' in right ? right : { list: right, record: right }) as unknown as Extract<
			RightsOf<R>,
			RightPair
		>;
		const shown = made ? shownFields(schema) : undefined;

		const views = viewsOf<NameIn<O>, Session, R>(name, setup.session, rights, {
			...origin,
			version
		});
		const listed = list({
			resourceName,
			origin,
			resource: () => resource as unknown as AnyResource,
			title,
			shape: {
				name: version === 0 ? resourceName : `${resourceName}.${version}`,
				schema,
				search,
				filters,
				sorts: sorts.length > 0 ? sorts : ['id']
			},
			rows: views.Rows as unknown as Domain.Projection.Any
		});
		const reads = queriesOf<Shown, NameIn<O>, Session, Extract<RightsOf<R>, RightPair>>(
			name,
			setup.session,
			rights,
			{
				listed,
				filterAs,
				views,
				actions: all,
				references: () => referencesOf(listed).map(({ target }) => target.rows),
				offers: () => [
					...offersOf(listed).map(({ target }) => target.rows),
					...(tagsIn(schema).length > 0 ? [listed.rows] : [])
				]
			}
		);
		const resource = Resource(resourceName, {
			...options,
			noun,
			schema,
			reads,
			filters,
			filterAs,
			list: options.list ?? shown?.list,
			detail: options.detail ?? shown?.detail,
			create,
			update,
			actions,
			person: setup.person,
			access: origin.sighted.access,
			checks: origin.checks
		} as never) as unknown as ResourceClass<
			Name,
			S,
			R,
			typeof reads,
			FiltersIn<O, F>,
			B,
			C,
			U,
			ActionsIn<O, A, M>,
			Asker,
			L,
			D,
			TimesIn<S, F>
		>;

		const mapping = {
			list: (listing: Listing<AnyResource>, after: string | null) => ({
				...listingOf(listing),
				after
			}),
			total: filteredOf,
			tally: ({ by, ...counted }: Counted<AnyResource>) => ({ ...filteredOf(counted), by }),
			lastPage: listingOf,
			record: (id: string) => ({ id }),
			row: (entry: object) => entry,
			found: (answer: object) => answer,
			refusedCursor: 'CursorRefused',
			watch: {
				view: views.Changes,
				state: ({ history }: Found<AnyResource>) => history.length
			},
			available: (available: object) => available,
			choices: {
				input: (field: string, { search }: { readonly search: string }) => ({ field, search }),
				entries: (choices: object) => choices
			}
		} as unknown as MappingOf<typeof resource>;

		const many = all
			.filter((action) => action.many)
			.map((action) =>
				startOf({ listed, log: views.Log as never }, action, filteredBy(listed, filterAs))
			);

		return Object.assign(resource, {
			from,
			many,
			starts: many.map(({ start }) => start) as unknown as StartsOf<
				Session,
				Extract<RightsOf<R>, RightPair>,
				Filtered<Shown>['filters'],
				readonly [...(U extends AnyAction ? readonly [U] : readonly []), ...ActionsIn<O, A, M>]
			>,
			mapping,
			views: [views.Log, views.Changes] as const,
			projection: views.Rows,
			queries: [
				reads.list,
				reads.total,
				reads.tally,
				reads.lastPage,
				reads.record,
				reads.available,
				reads.choices
			] as const,
			layer: Layer.unwrap(
				Effect.map(
					Effect.promise(() => import('./server.ts')),
					({ liveOf }) => liveOf<NameIn<O>>(setup as never, listed, { ...views, reads, version })
				)
			)
		});
	};

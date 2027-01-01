import type * as Domain from '@alchemy.run/domain';
import type { PolicyKey } from '@alchemy.run/domain/Policy';
import type { ProjectionKey } from '@alchemy.run/domain/Projection';
import type { QueryKey } from '@alchemy.run/domain/Query';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Schema from 'effect/Schema';
import {
	CHECKED,
	choiceOf,
	followingIn,
	inputNamesOf,
	LIST_PLACE,
	narrowedOf,
	nounOf,
	offersIn,
	offersUsedIn,
	pictureFieldsOf,
	othersOf,
	refuse,
	Resource,
	type SecretOf,
	TIMES,
	type After,
	type AnyAction,
	type AnyCalendarOptions,
	type AnyResource,
	type Asking,
	type CalendarChecked,
	type CalendarIn,
	type CalendarOptions,
	type Command,
	type Counted,
	type Counting,
	type EditableIn,
	type FieldOf,
	type Filtered,
	type Found,
	type Link,
	type Listing,
	type LateListOn,
	type ListOf,
	type Mistake,
	type Note,
	type Noun,
	type Open,
	type OwnLensOf,
	type RecordSchema,
	type ResourceClass,
	type Right,
	type RightPair,
	type RightsOf,
	type Sections,
	type SectionsInUse
} from '#repo/core/internal';
import {
	actionsFor,
	linkActionsFor,
	moveFor,
	withTexts,
	type ActionsFor,
	type LinkActionsFor,
	type OnMany,
	type Written,
	type WrittenLink
} from './actions.ts';
import type { Setup } from './aggregate.ts';
import { erasureOf, type ErasureOf } from './deletion.ts';
import { exportQueryOf, type ExportQuery } from './export.ts';
import { filePartsOf, type FilePartsOf, type Pictured } from './file-parts.ts';
import type { FileStore } from './files/store.ts';
import { revealingOf, type RevealingOf } from './secret-parts.ts';
import type { SecretKeys } from './secret-service.ts';
import { isStamp, withListPlace, type Actor } from './flat.ts';
import { checkLenses } from './lens-checks.ts';
import type { LensOver } from './lens.ts';
import { emptierOf, type EmptierOf } from './link.ts';
import type { Reading } from './here-live.ts';
import { checkOffered } from './others.ts';
import type { KeyOf, ReadAlone } from './own-rows.ts';
import {
	list,
	listedByConditions,
	listedByOffers,
	offersOf,
	originOf,
	referencesOf,
	tagsIn,
	type From,
	type NameIn,
	type Origin
} from './origin.ts';
import {
	nameOfFilter,
	ownAmong,
	type ChoicesIn,
	type FilterIn,
	type NameOfFilter
} from './own-filter.ts';
import {
	askedOf,
	queriesOf,
	viewsOf,
	type Asked,
	type OtherSide,
	type QueriesFor
} from './reads.ts';
import {
	checkOwnFilters,
	type FiltersFit,
	type FiltersHeld,
	type OpenByFields
} from './own-filter-checks.ts';
import { checkWhole } from './named.ts';
import { RecordUnfit, unfitMistake } from './refusals.ts';
import type { DeclaredImport, ImportOf, ImportParts } from './import.ts';
import type { Runs, StartsOf } from './run.ts';
import type { Searched } from './search.ts';
import type { MappingOf } from './source.ts';
import type { Suggestable } from './path.ts';
import { checkSuggests, suggestsBeside, type Suggests } from './suggests.ts';
import type { SoleField } from './taken.ts';
import { isWork } from './work.ts';

const filteredOf = ({ search, filters, lens }: Filtered<AnyResource>) => ({
	search,
	filters,
	...(lens !== undefined && { lens })
});
const listingOf = ({ sort, take, ...filtered }: Listing<AnyResource>) => ({
	...filteredOf(filtered),
	sort,
	take
});

export type { OnMany } from './actions.ts';
type MadeOf<O, M extends OnMany = never> = O extends Written
	? ActionsFor<O, M>
	: O extends WrittenLink
		? LinkActionsFor<O>
		: undefined;
export type Made<O, Part extends 'create' | 'update'> =
	MadeOf<O> extends { readonly [P in Part]: infer A } ? Extract<A, AnyAction> : undefined;
export type ActionsIn<O, A extends readonly AnyAction[], M extends OnMany = never> =
	MadeOf<O, M> extends {
		readonly archive: infer Archive;
		readonly restore: infer Restore;
		readonly remove: infer Remove;
	}
		? readonly [...A, ...Kept<Archive>, ...Kept<Restore>, ...Kept<Remove>]
		: A;
type Kept<Part> = Part extends AnyAction ? readonly [Part] : readonly [];
type Lacks<O, Part extends OnMany> = O extends { readonly [P in Part]: Command } ? never : Part;
type OrderOf<O> = O extends { readonly Reorder: infer C extends Command }
	? { readonly within: string | null; readonly move: AnyAction & { readonly command: C } }
	: undefined;
export type FiltersIn<O extends From, F extends string> = O extends Written
	? F | ('archived' & FieldOf<O['schema']>)
	: O extends WrittenLink
		? F | (O['between'][number] & FieldOf<O['schema']>)
		: F;
type SortedBy<O extends From, B extends string> = [B] extends [never]
	? 'id' & FieldOf<O['schema']>
	: B;
type Timed = 'createdAt' | 'changedAt';
export type SortsIn<O extends From, B extends string> = O extends Written
	? | SortedBy<O, B>
		| (('archivedAt' | Timed) & FieldOf<O['schema']>)
		| (O extends { readonly ordering: unknown } ? typeof LIST_PLACE : never)
	: O extends WrittenLink
		? SortedBy<O, B> | (Timed & FieldOf<O['schema']>)
		: SortedBy<O, B>;
type KeyField<S extends RecordSchema> = {
	[F in FieldOf<S>]: [Exclude<S['Type'][F & keyof S['Type']], string | null>] extends [never]
		? F
		: [Exclude<S['Type'][F & keyof S['Type']], number | null>] extends [never]
			? F
			: never;
}[FieldOf<S>];

export interface Shown<
	Name extends string,
	O extends From,
	R,
	F,
	B extends string,
	C extends AnyAction | undefined,
	U extends AnyAction | undefined,
	A extends readonly AnyAction[],
	M extends OnMany,
	Asker,
	L extends string,
	D extends string,
	K
> extends Pick<
	ResourceClass<
		Name,
		O['schema'],
		R,
		AnyResource['reads'],
		FiltersIn<O, NameOfFilter<F>>,
		SortsIn<O, B>,
		C,
		U,
		ActionsIn<O, A, M>,
		Asker,
		L,
		D,
		ChoicesIn<F>,
		CalendarIn<K>
	>,
	keyof AnyResource
> {
	readonly resourceName: Name;
}

type LensesOver<S extends RecordSchema> = ReadonlyArray<LensOver<S> | OwnLensOf<S>>;
type Titled<O extends From> = O extends WrittenLink
	? { readonly title?: FieldOf<O['schema']> }
	: { readonly title: FieldOf<O['schema']> };
export interface Options<
	O extends From,
	R extends Right | RightPair,
	F extends FilterIn<O['schema']>,
	B extends FieldOf<O['schema']>,
	C extends AnyAction | undefined,
	U extends AnyAction | undefined,
	A extends readonly AnyAction[],
	L extends FieldOf<O['schema']>,
	D extends FieldOf<O['schema']>,
	Ls extends readonly LateListOn[],
	M extends OnMany,
	I extends Right,
	K extends CalendarOptions<O['schema']>,
	Ns extends LensesOver<O['schema']>,
	E extends Right
> {
	readonly from: O;
	readonly right: R;
	readonly noun?: Noun;
	readonly subtitle?: FieldOf<O['schema']>;
	readonly search?: ReadonlyArray<FieldOf<O['schema']>>;
	readonly filters?: readonly F[];
	readonly filterGroups?: { readonly [title: string]: ReadonlyArray<NoInfer<Extract<F, string>>> };
	readonly sorts?: readonly B[];
	readonly sort?: { readonly by: FieldOf<O['schema']>; readonly descending?: boolean };
	readonly list?: readonly L[];
	readonly detail?: readonly D[];
	readonly editInList?: ReadonlyArray<EditableIn<O['schema']>>;
	readonly calendar?: K & CalendarChecked<K>;
	readonly note?: Note<O['schema']>;
	readonly sections?: O extends Written | WrittenLink
		? SectionsInUse<O['schema']>
		: Sections<O['schema']>;
	readonly widths?: { readonly [Field in FieldOf<O['schema']>]?: number };
	readonly group?: string;
	readonly inMenu?: boolean;
	readonly pinned?: boolean;
	readonly alsoCalled?: readonly string[];
	readonly inSearch?: boolean;
	readonly links?: ReadonlyArray<Link<O['schema']>>;
	readonly lists?: Ls;
	readonly create?: C;
	readonly copies?: O extends { readonly link: unknown } ? never : boolean;
	readonly update?: U;
	readonly actions?: A;
	readonly onMany?: O extends Written
		? ReadonlyArray<Exclude<M, { [Part in OnMany]: Lacks<O, Part> }[OnMany]>>
		: never;
	readonly imports?: O extends Written
		? I | { readonly right: I; readonly by?: KeyField<O['schema']> }
		: never;
	readonly exports?: E;
	readonly sharesViews?: Right | false;
	readonly lenses?: Ns;
	readonly waits?: Domain.Filter<Omit<O['schema']['Type'], ListOf<O['schema']>>>;
	readonly open?: Open<O['schema'], NoInfer<Extract<F, string>>>;
	readonly version?: number;
}

const NOTHING = { imports: undefined };

const importIn = (imports: Right | DeclaredImport | undefined): DeclaredImport | undefined =>
	imports === undefined || 'right' in imports ? imports : { right: imports };

const shownFields = ({ fields }: RecordSchema) => {
	const own = Object.keys(fields).filter((field) => !isStamp(field) && field !== 'id');
	return { list: own, detail: [...own, 'id'] };
};

const checkUnfit = ({ checks, sighted }: Origin, actions: readonly AnyAction[]) => {
	if (checks.filters.length === 0) return;
	const stores = actions.find(
		({ command }) =>
			inputNamesOf(command).some((input) => input !== 'id' && input in sighted.schema.fields) &&
			!command.rejects.includes(RecordUnfit)
	);
	if (stores) refuse(unfitMistake(stores.command.tag));
};

const checkOneWayBack = (
	resourceName: string,
	{ aggregate }: Origin,
	actions: readonly AnyAction[]
) => {
	const other = actions.find(({ restores }) => restores);
	if (other)
		refuse(
			`${resourceName} would restore a record with ${other.actionName} and with Restore${aggregate.aggregateName}. Set restores: false on the aggregate, or leave restores out of the action`
		);
};

const checkSectionsInUse = (resourceName: string, sections: object) => {
	const [closing] = Object.entries(sections).find(([, section]) => 'when' in section) ?? [];
	if (closing !== undefined)
		refuse(`${resourceName} has a section ${closing} with when. Put when on the aggregate`);
};

type Erasing<O extends From, Part extends keyof ErasureOf<NameIn<O>>> = O extends {
	readonly Emptied: unknown;
}
	? readonly [ErasureOf<NameIn<O>>[Part]]
	: readonly [];
type Emptying<O extends From> = O extends { readonly link: unknown }
	? readonly [EmptierOf<NameIn<O>>]
	: readonly [];
type ErasureKeys<O extends From> = O extends { readonly Emptied: unknown }
	? PolicyKey<`${NameIn<O>}Erasure`> | ProjectionKey<`${NameIn<O>}Deletions`>
	: never;

type Filing<
	O extends From,
	Session extends Right,
	R extends Right | RightPair,
	Part extends keyof FileParts<O, Session, R>
> = O extends { readonly FileRequested: unknown }
	? readonly [FileParts<O, Session, R>[Part]]
	: readonly [];
type FileParts<O extends From, Session extends Right, R extends Right | RightPair> = FilePartsOf<
	NameIn<O>,
	Session,
	O extends { readonly writes: infer W extends Right } ? W : Right,
	Extract<RightsOf<R>, RightPair>['record'],
	Extract<RightsOf<R>, RightPair>['list']
>;
type Picturing<O extends From, Session extends Right, R extends Right | RightPair> =
	Pictured<O> extends true ? Filing<O, Session, R, 'Pictures'> : readonly [];
type FileKeys<O extends From> = O extends { readonly FileRequested: unknown }
	? PolicyKey<`${NameIn<O>}Files`> | QueryKey<`${NameIn<O>}Upload`> | QueryKey<`${NameIn<O>}File`>
	: never;
type PictureKeys<O extends From> = O extends { readonly FileRequested: unknown }
	? Pictured<O> extends true
		? QueryKey<`${NameIn<O>}Pictures`>
		: never
	: never;
type FilesNeeded<O extends From> = O extends { readonly FileRequested: unknown }
	? FileStore
	: never;

type RevealedBy<O extends From> = O extends { readonly reveals: infer V extends Right } ? V : never;
type Showing<O extends From, Session extends Right, R extends Right | RightPair> = [
	RevealedBy<O>
] extends [never]
	? readonly []
	: readonly [
			RevealingOf<NameIn<O>, Session, Extract<RightsOf<R>, RightPair>['record'], RevealedBy<O>>
		];
type SecretKey<O extends From> = [RevealedBy<O>] extends [never]
	? never
	: QueryKey<`${NameIn<O>}Secret`>;
type VaultNeeded<O extends From> = O extends Written
	? [SecretOf<O['schema']>] extends [never]
		? never
		: Domain.Vault | SecretKeys
	: never;

type Exporting<
	O extends From,
	Session extends Right,
	R extends Right | RightPair,
	E extends Right
> = [E] extends [never]
	? readonly []
	: readonly [ExportQuery<NameIn<O>, Session, Extract<RightsOf<R>, RightPair>, E>];
type ExportKeys<O extends From, E extends Right> = [E] extends [never]
	? never
	: QueryKey<`${NameIn<O>}Export`>;

type RunsAlone<A, Id> = A extends {
	readonly actionName: infer Name extends string;
	readonly command: infer C extends Domain.Command.Any;
	readonly many: true;
}
	? [Exclude<Domain.Command.ContextOf<C>, Id>] extends [never]
		? unknown
		: Mistake<`${Name} runs on many records, and a run knows the person alone. The middleware of its command also provides ${KeyOf<Exclude<Domain.Command.ContextOf<C>, Id>>}: use one that provides the person alone, or leave many out`>
	: unknown;

type MadeOnMany<M> = [M] extends [never] ? never : { readonly many: true };

export const resourceWith =
	<Session extends Right, Asker extends Actor, Id>(
		setup: Setup<Session, Asker>,
		{
			startOf,
			workOf,
			importOf,
			PilasterRun
		}: Pick<Runs, 'startOf' | 'workOf'> &
			Pick<ImportParts, 'importOf'> & { readonly PilasterRun: Domain.Aggregate.Any }
	) =>
	<
		const Name extends string,
		const O extends From,
		R extends Right | RightPair,
		F extends FilterIn<O['schema']> = never,
		B extends FieldOf<O['schema']> = never,
		C extends AnyAction | undefined = Made<O, 'create'>,
		U extends AnyAction | undefined = Made<O, 'update'>,
		const A extends readonly AnyAction[] = readonly [],
		L extends FieldOf<O['schema']> = FieldOf<O['schema']>,
		D extends FieldOf<O['schema']> = FieldOf<O['schema']>,
		const Ls extends readonly LateListOn[] = readonly [],
		const M extends OnMany = never,
		I extends Right = never,
		const K extends CalendarOptions<O['schema']> = never,
		const Ns extends LensesOver<O['schema']> = readonly [],
		E extends Right = never
	>(
		resourceName: Name,
		options: Options<O, R, F, B, C, U, A, L, D, Ls, M, I, K, Ns, E> &
			Titled<O> & {
				readonly filters?: FiltersFit<F, O['schema'], Name>;
				readonly open?: OpenByFields<F, Name>;
				readonly update?: RunsAlone<U, Id>;
				readonly suggests?: O extends Written | WrittenLink ? Suggestable<O['schema']> : never;
				readonly actions?: { readonly [I in keyof A]: RunsAlone<A[I], Id> };
				readonly lenses?: {
					readonly [I in keyof Ns]: ReadAlone<Ns[I], U | A[number] | MadeOnMany<M>, Id> &
						FiltersHeld<Ns[I], F, Name>;
				};
			}
	) => {
		type S = O['schema'];
		const { from, right, search = [], version = 0 } = options;
		const lenses = narrowedOf({ lenses: options.lenses ?? [] });
		const calendar: AnyCalendarOptions | undefined = options.calendar;
		const { schema } = from;
		const noun = options.noun ?? nounOf(resourceName);
		const origin = originOf(from);
		const onMany: readonly OnMany[] = options.onMany ?? [];
		const { link, ordering } = origin;
		const title =
			(options as unknown as { readonly title?: FieldOf<S> }).title ?? link?.between[1] ?? 'id';
		const written = origin.archives
			? actionsFor(from as unknown as Written, noun, onMany)
			: undefined;
		const made = link ? linkActionsFor(from as unknown as WrittenLink, noun) : written;
		const between = link?.between ?? [];
		const suggests = suggestsBeside(options.suggests as Suggests | undefined, between);
		const suggesting = (action: AnyAction | undefined) => action && { ...action, suggests };
		const create = withTexts(options.create, noun) ?? suggesting(made?.create);
		const update = withTexts(options.update, noun) ?? suggesting(made?.update);
		const own = (options.actions ?? []).map((action) => withTexts(action, noun));
		if (CHECKED && options.suggests)
			checkSuggests({
				resourceName,
				schema,
				suggests,
				between,
				forms: [
					options.create ? undefined : made?.create,
					options.update ? undefined : made?.update
				].filter((action) => action !== undefined)
			});
		if (CHECKED) checkOwnFilters(resourceName, { ...options, lenses });
		if (CHECKED && made?.restore) checkOneWayBack(resourceName, origin, own);
		const actions = [
			...own,
			...(made ? [made.archive ?? [], made.restore ?? [], made.remove ?? []].flat() : [])
		];
		const move = written && moveFor(from as unknown as Written, noun);
		const all = [create, update, ...actions, move].filter((action) => action !== undefined);
		if (CHECKED) {
			if (made) checkSectionsInUse(resourceName, options.sections ?? {});
			else checkUnfit(origin, all);
			const [following] = [schema, ...all.map(({ command }) => command)].flatMap(({ fields }) =>
				followingIn(fields as Schema.Struct.Fields)
			);
			if (following !== undefined)
				refuse(
					`The field ${following} of ${resourceName} has follows in its annotation, and nobody would say which records fit. Name it in offers of the aggregate, with follows and where`
				);
			for (const action of [update, ...own.filter(({ on }) => on)])
				if (action) checkWhole(action.command, schema);
		}
		const declaredFilters = ownAmong(options.filters ?? []);
		const ownFilters = Object.fromEntries(declaredFilters.map((each) => [each.filterName, each]));
		const filterAs = Object.fromEntries(
			declaredFilters.map((each) => [each.filterName, choiceOf(each)])
		);
		const filters = [
			...new Set([
				...(options.filters ?? []).map(nameOfFilter),
				...(written ? ['archived'] : []),
				...(link?.between ?? [])
			])
		];
		const sorts = [
			...new Set([
				...(options.sort ? [options.sort.by] : []),
				...(ordering?.within === null ? [LIST_PLACE] : []),
				...(options.sorts?.length ? options.sorts : ['id']),
				...(ordering ? [LIST_PLACE] : []),
				...(written ? ['archivedAt'] : []),
				...(made ? Object.keys(TIMES) : [])
			])
		];
		const name = origin.aggregate.aggregateName as NameIn<O>;
		const rights = ('list' in right ? right : { list: right, record: right }) as unknown as Extract<
			RightsOf<R>,
			RightPair
		>;
		const shown = made ? shownFields(schema) : undefined;

		const declared = importIn(options.imports as Right | DeclaredImport | undefined);

		const views = viewsOf<NameIn<O>, Session, R>(name, setup.session, rights, {
			...origin,
			version
		});
		const emptier = link && emptierOf(name, origin.aggregate);
		const erasure = origin.deletion && erasureOf(name, origin.aggregate, origin.deletion);
		const files =
			origin.attaching &&
			filePartsOf(name, {
				session: setup.session,
				writes: (from as unknown as Written).writes,
				reads: rights.record,
				noun,
				origin,
				attaching: origin.attaching,
				log: views.Log,
				listed: rights.list,
				rows: views.Rows as unknown as Domain.Projection.Any
			});
		const reveals = origin.readings?.reveals;
		const revealing =
			reveals &&
			revealingOf(
				name,
				schema,
				{ session: setup.session, reads: rights.record, reveals },
				views.Log
			);
		const pictures = pictureFieldsOf(schema.fields).length > 0 && files;
		const tableAt = (number: number) => (number === 0 ? resourceName : `${resourceName}.${number}`);
		const listed = list({
			resourceName,
			origin,
			resource: () => resource as unknown as AnyResource,
			title,
			takesLens: lenses.length > 0,
			suggests,
			ownFilters,
			shape: {
				name: tableAt(version),
				of: { aggregate: name, resource: resourceName },
				schema: ordering ? withListPlace(schema) : schema,
				search,
				filters: [
					...new Set([
						...[...filters, ...lenses.flatMap((lens) => lens.filters)].filter(
							(name) => !(name in ownFilters)
						),
						...(calendar
							? [calendar.start, calendar.end, ...Object.keys(calendar.where ?? {})]
							: [])
					])
				],
				sorts: [
					...new Set([
						...sorts,
						...lenses.flatMap(({ sort }) => sort?.by ?? []),
						...(calendar ? [calendar.end] : [])
					])
				],
				...(ordering?.within != null && { placedWithin: ordering.within }),
				...(link && { ends: link.between }),
				asks: othersOf({ lenses, ownFilters }).length > 0,
				...('uniqueFields' in from && {
					unique: (from.uniqueFields as readonly SoleField[]).map(({ field }) => field)
				}),
				...(declared?.by !== undefined && { by: declared.by })
			},
			rows: views.Rows as unknown as Domain.Projection.Any,
			past: views.Past && {
				rows: views.Past as unknown as Domain.Projection.Any,
				table: `${name}Past${version === 0 ? '' : `.${version}`}`
			},
			former: origin.empties ? Array.from({ length: version }, (_, number) => tableAt(number)) : [],
			waits: [views.Rows, ...(erasure ? [erasure.Deletions] : [])] as never
		});
		const references = () => referencesOf(listed).flatMap(({ target }) => target.waits);
		const listReads = () => [
			...references(),
			...listedByConditions(listed).flatMap(({ waits }) => waits)
		];
		const exported =
			options.exports &&
			exportQueryOf(name, setup.session, rights, options.exports, {
				listed,
				noun,
				waits: () => [...new Set([listed.rows, ...listReads()])]
			});
		const reads = queriesOf(name, setup.session, rights, {
			noun,
			listed,
			views,
			actions: all,
			references,
			listReads,
			offers: () => {
				if (CHECKED) checkOffered(listed);
				return [
					...offersOf(listed).map(({ target }) => target.rows),
					...listedByOffers(listed).flatMap(({ waits }) => waits),
					...(link || tagsIn(schema).length > 0 || offersUsedIn(schema.fields).length > 0
						? [listed.rows]
						: [])
				];
			}
		}) as unknown as QueriesFor<
			Asked<
				Shown<Name, O, R, F, B, C, U, A, M, Asker, L, D, K>,
				NameIn<O>,
				Session,
				Extract<RightsOf<R>, RightPair>,
				O extends { readonly link: unknown } ? OtherSide : Record<never, never>
			>
		>;
		const resource = Resource(resourceName, {
			...options,
			inMenu: options.inMenu ?? (!link || options.group !== undefined),
			title,
			noun,
			schema,
			reads,
			filters,
			filterAs,
			ownFilters,
			sorts,
			...(ordering && move && { ordered: { within: ordering.within, move } }),
			list: options.list ?? shown?.list,
			detail: options.detail ?? shown?.detail,
			create,
			update,
			actions,
			person: setup.person,
			access: origin.sighted.access,
			checks: origin.checks,
			narrows: origin.sighted.sees ?? (() => false)
		} as never) as unknown as ResourceClass<
			Name,
			S,
			R,
			typeof reads,
			FiltersIn<O, NameOfFilter<F>>,
			SortsIn<O, B>,
			C,
			U,
			ActionsIn<O, A, M>,
			Asker,
			L,
			D,
			ChoicesIn<F>,
			CalendarIn<K>,
			Ns,
			Ls
		>;

		if (CHECKED) checkLenses(listed);

		const pageOf = (listing: Listing<AnyResource>, after: After) => ({
			...listingOf(listing),
			after
		});
		const mapping = {
			list: pageOf,
			listAt: pageOf,
			total: ({ except, ...filtered }: Counting<AnyResource>) => ({
				...filteredOf(filtered),
				...(except !== undefined && { except })
			}),
			tally: ({ search, filters, lens, ...measured }: Counted<AnyResource>) => ({
				...filteredOf({ search, filters, ...(lens !== undefined && { lens }) }),
				...measured
			}),
			lastPage: listingOf,
			record: (id: string, past?: number) => ({ id, ...(past !== undefined && { past }) }),
			row: (entry: object) => entry,
			found: (answer: object) => answer,
			refusedCursor: 'CursorRefused',
			watch: {
				view: views.Changes,
				state: ({ history }: Found<AnyResource>) => history.length
			},
			available: (available: object) => available,
			choices: {
				input: (field: string, { search, values, fits, other, chosen }: Asking<AnyResource>) => ({
					field,
					search,
					...(fits && field in offersIn(schema) && { follows: values }),
					...(link && other !== undefined && { other }),
					...(chosen !== undefined && { chosen })
				}),
				entries: (choices: object) => choices
			},
			...(origin.attaching &&
				files && {
					files: {
						request: origin.attaching.RequestFile,
						upload: files.Upload,
						open: files.Open,
						...(pictures && { pictures: pictures.Pictures })
					}
				}),
			...(revealing && { secret: revealing })
		} as unknown as MappingOf<typeof resource>;

		const asked = askedOf(listed, options.lenses ?? []);
		const many = all
			.filter((action) => action.many)
			.map((action) => startOf({ listed, log: views.Log as never }, action, asked));
		const works = all.filter(isWork).map((action) => workOf(listed, action));
		if (CHECKED && declared && !written)
			refuse(
				`${resourceName} imports records that Records.Aggregate does not write. Make its aggregate with Records.Aggregate, or leave imports out`
			);
		if (CHECKED && link && options.copies)
			refuse(
				`${resourceName} has copies, and its records are links. A pair has one link, so leave copies out`
			);
		const { imports, ...importing } =
			declared && written
				? importOf({ listed, log: views.Log as never }, declared, written)
				: NOTHING;

		return Object.assign(resource, {
			ordered: resource.ordered as OrderOf<O>,
			from,
			reading: { listed, log: views.Log as never } as Reading,
			tellsWhoIsHere: resource.update !== undefined,
			sharesViews: (options.sharesViews ?? (made && update?.right)) || undefined,
			reveals: revealing && reveals,
			erases: (written?.remove as AnyAction | undefined)?.command,
			between: link?.between,
			many,
			works,
			imports,
			exports: exported && { right: options.exports, query: exported },
			importing: 'start' in importing ? [importing] : [],
			starts: [
				...many.map(({ start }) => start),
				...works.map(({ start }) => start),
				...('start' in importing ? [importing.start] : [])
			] as unknown as readonly [
				...StartsOf<
					Session,
					Extract<RightsOf<R>, RightPair>,
					Filtered<Shown<Name, O, R, F, B, C, U, A, M, Asker, L, D, K>>['filters'],
					readonly [...(U extends AnyAction ? readonly [U] : readonly []), ...ActionsIn<O, A, M>]
				>,
				...([I] extends [never]
					? readonly []
					: readonly [ImportOf<Session, Extract<RightsOf<R>, RightPair>, I, NameIn<O>>])
			],
			mapping,
			searched: { listed, log: views.Log as never } satisfies Searched as Searched,
			views: [views.Log, views.Changes] as const,
			projection: views.Rows,
			projections: [
				views.Rows,
				...(views.Past ? [views.Past] : []),
				...views.former,
				...(erasure ? [erasure.Deletions] : [])
			] as unknown as readonly [typeof views.Rows, ...Erasing<O, 'Deletions'>],
			policies: [
				...(erasure ? [erasure.Policy] : []),
				...(files ? [files.Policy] : [])
			] as unknown as readonly [...Erasing<O, 'Policy'>, ...Filing<O, Session, R, 'Policy'>],
			rewrites: [...(erasure ? [erasure.Erase] : []), ...(emptier ? [emptier] : [])] as unknown as [
				...Erasing<O, 'Erase'>,
				...Emptying<O>
			],
			queries: [
				reads.list,
				reads.total,
				reads.tally,
				reads.lastPage,
				reads.record,
				reads.available,
				reads.choices,
				...((files ? [files.Upload, files.Open] : []) as unknown as readonly [
					...Filing<O, Session, R, 'Upload'>,
					...Filing<O, Session, R, 'Open'>
				]),
				...((pictures ? [pictures.Pictures] : []) as unknown as Picturing<O, Session, R>),
				...((exported ? [exported] : []) as unknown as Exporting<O, Session, R, E>),
				...((revealing ? [revealing] : []) as unknown as Showing<O, Session, R>)
			] as const,
			layer: Layer.unwrap(
				Effect.map(
					Effect.promise(() => import('./server.ts')),
					({ erasureLive, filesLive, liveOf, secretsLive, wholeLive }) => {
						const live = liveOf<NameIn<O>>(setup as never, listed, { ...views, reads, exported });
						return Layer.mergeAll(
							live,
							wholeLive(listed),
							erasure
								? erasureLive(listed, erasure as never, PilasterRun as never, views.Log as never)
								: Layer.empty,
							files
								? filesLive(setup as never, listed, files as never, views.Log as never)
								: Layer.empty,
							revealing ? secretsLive(setup as never, listed, revealing as never) : Layer.empty
						) as unknown as Layer.Layer<
							| Layer.Success<typeof live>
							| ErasureKeys<O>
							| FileKeys<O>
							| PictureKeys<O>
							| ExportKeys<O, E>
							| SecretKey<O>,
							Layer.Error<typeof live>,
							Layer.Services<typeof live> | FilesNeeded<O> | VaultNeeded<O>
						>;
					}
				)
			)
		});
	};

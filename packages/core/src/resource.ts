import type * as Context from 'effect/Context';
import { memoize } from 'effect/Function';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { CHECKED } from './checked.ts';
import type { Rule } from './access.ts';
import { NO_CHECKS, type RecordChecks } from './check.ts';
import {
	askedFields,
	checkAction,
	filesAskedIn,
	inputOutlinesOf,
	NewId,
	type AnyAction
} from './action.ts';
import { declare, refuse, repeatedIn, type Mistake } from './declare.ts';
import { acceptsNull } from './ast.ts';
import {
	calendarOf,
	checkCalendar,
	type Calendar,
	type CalendarChecked,
	type CalendarIn,
	type CalendarOptions
} from './calendar.ts';
import { checkEdits, type EditableIn } from './edit-in-list.ts';
import { holdsEntries } from './entries.ts';
import { fileFieldFor, fileIn } from './file.ts';
import {
	fieldOf,
	kindSetFor,
	languagesMistake,
	literalsOf,
	outlineOf,
	referencesIn,
	relationOf,
	targetOf
} from './field.ts';
import { narrowingOf, orEmpty, PRESENT, valueOf, type Format } from './filter.ts';
import type { AnyLens } from './lens.ts';
import type { Open } from './open.ts';
import type { OwnFilters } from './own-filter.ts';
import type { OwnLensOf } from './own-lens.ts';
import { checkLinks, type Link } from './link.ts';
import { TimeWord } from './period.ts';
import { checkSections, type AnySections, type Sections } from './sections.ts';
import { linesOf } from './lines.ts';
import { checkSubtitle } from './subtitle.ts';
import { checkUsedWords } from './used-words.ts';
import { partsIn } from './part-list.ts';
import { secretIn, secretsIn } from './secret.ts';
import { nounOf, type Noun } from './words.ts';
import type { FieldOf, RecordOf, RecordSchema, ReferenceOf } from './record.ts';
import {
	checkCarries,
	type Carries,
	type Command,
	type OneRightOrTwo,
	type Query,
	type Right,
	type RightPair,
	type RightsOf
} from './right.ts';

export const SAVED_VIEW = 'saved_view';
export const ADDRESS_PARTS = ['search', 'sort', 'page', 'page_size', 'cursor', SAVED_VIEW] as const;
type AddressPart = (typeof ADDRESS_PARTS)[number];

const filterMistake = <F extends string>(field: F) =>
	`The filter ${field} has the name of a part of the address, so give the field another name` as const;

type FreeInAddress<F extends string> = [Extract<F, AddressPart>] extends [never]
	? unknown
	: string extends F
		? unknown
		: Mistake<ReturnType<typeof filterMistake<Extract<F, AddressPart>>>>;

const strayMistake = <F extends string>(field: F) =>
	`The field ${field} has values to filter by and is no filter, so add it to filters` as const;

type EachFilters<V, F> = {
	readonly [Field in Exclude<keyof V, F>]: Mistake<ReturnType<typeof strayMistake<Field & string>>>;
};

type NameOf<A> = A extends AnyAction ? A['actionName'] : never;

type Named<A extends AnyAction, Taken> = string extends A['actionName']
	? Mistake<'The types have lost the name of this action'>
	: A['actionName'] extends Taken
		? Mistake<`Two actions are named ${A['actionName']}`>
		: unknown;

type EachNamedOnce<A extends readonly unknown[], Taken> = A extends readonly [
	infer First extends AnyAction,
	...infer Others
]
	? readonly [Named<First, Taken>, ...EachNamedOnce<Others, Taken | First['actionName']>]
	: readonly [];

type NamedOnce<A extends readonly AnyAction[], Taken> = number extends A['length']
	? Mistake<'The types have lost the names of these actions, so declare the list as const'>
	: EachNamedOnce<A, Taken>;

export interface Reads {
	readonly list: Query;
	readonly total: Query;
	readonly lastPage: Query;
	readonly record: Query;
	readonly available?: Query;
	readonly choices?: Query;
	readonly tally?: Query;
}

const NEEDS = {
	list: ['list', 'record'],
	total: ['list'],
	lastPage: ['list', 'record'],
	record: ['record'],
	available: ['list'],
	choices: ['record'],
	tally: ['list', 'record']
} as const satisfies Readonly<Record<keyof Reads, ReadonlyArray<keyof RightPair>>>;

type NeededFor<Read> = (typeof NEEDS)[Read & keyof Reads][number];

type EachCarries<Q, R> = {
	readonly [Read in keyof Q]: Read extends keyof Reads
		? [Extract<Q[Read], Query>] extends [never]
			? unknown
			: Carries<Extract<Q[Read], Query>, RightsOf<R>[NeededFor<Read>]>
		: Mistake<`A resource has no read named ${Read & string}`>;
};

export interface ListOn {
	readonly of: () => AnyResource;
	readonly through: string;
}

export interface LateListOn {
	readonly of: () => void;
	readonly through: string;
}

export const listMistake = <Field extends string, Of extends string, Name extends string>(
	field: Field,
	of: Of,
	name: Name
) =>
	`The field ${field} of ${of} is no reference to the schema of ${name}. Declare it with Admin.refersTo` as const;

type WrongList<L extends LateListOn, S, Name extends string> =
	ReturnType<L['of']> extends infer Of extends AnyResource
		? RecordSchema extends Of['schema']
			? never
			: L['through'] extends ReferenceOf<Of['schema'], S>
				? never
				: ReturnType<typeof listMistake<L['through'], Of['resourceName'], Name>>
		: `${Name} lists something that is no resource`;

export type EachRefers<Ls extends readonly ListOn[], S, Name extends string> = {
	readonly [I in keyof Ls]: [WrongList<Ls[I], S, Name>] extends [never]
		? unknown
		: { readonly through: Mistake<WrongList<Ls[I], S, Name>> };
};

type WrongLists<Ls extends readonly LateListOn[], S, Name extends string> = {
	readonly [I in keyof Ls]: WrongList<Ls[I], S, Name>;
}[number];

type NoClass<Message extends string> = Mistake<Message> | undefined;

type Declared<Ls extends readonly LateListOn[], S, Name extends string> = [
	WrongLists<Ls, S, Name>
] extends [never]
	? object
	: NoClass<WrongLists<Ls, S, Name>>;

type RunsOn<S extends RecordSchema> = AnyAction & { readonly on: S | undefined };
type RunsOnOne<S extends RecordSchema> = AnyAction & { readonly on: S };
type RunsAlone = AnyAction & { readonly on: undefined };

export interface Imports {
	readonly right: Right;
	readonly by: string | undefined;
	readonly command: Command;
}

export interface Exports {
	readonly right: Right;
	readonly query: Query;
}

export interface OwnOrder {
	readonly within: string | null;
	readonly move: AnyAction;
}

export interface AnyResource {
	readonly kind: 'Resource';
	readonly resourceName: string;
	readonly noun: Noun;
	readonly schema: RecordSchema;
	readonly right: RightPair;
	readonly reads: Reads;
	readonly title: string;
	readonly subtitle: string | undefined;
	readonly search: readonly string[];
	readonly filters: readonly string[];
	readonly filterAs: { readonly [field in string]?: Schema.Constraint };
	readonly ownFilters: OwnFilters;
	readonly filterGroups: { readonly [title in string]?: readonly string[] };
	readonly sorts: readonly string[];
	readonly sort?: { readonly by: string; readonly descending?: boolean } | undefined;
	readonly ordered?: OwnOrder | undefined;
	readonly list: readonly string[];
	readonly widths: { readonly [field in string]?: number };
	readonly detail: readonly string[];
	readonly editInList: readonly string[];
	readonly calendar: Calendar | undefined;
	readonly note: ((record: never) => string) | undefined;
	readonly sections: AnySections;
	readonly group: string | undefined;
	readonly inMenu: boolean;
	readonly pinned: boolean;
	readonly alsoCalled: readonly string[];
	readonly inSearch: boolean;
	readonly create: AnyAction | undefined;
	readonly copies: boolean;
	readonly update: AnyAction | undefined;
	readonly actions: readonly AnyAction[];
	readonly links: ReadonlyArray<Link<never>>;
	readonly lists: readonly ListOn[];
	readonly access: { readonly [field in string]?: Rule<never, never> };
	readonly checks: RecordChecks;
	readonly lenses: readonly AnyLens[];
	readonly lens?: AnyLens;
	readonly waits?: object | undefined;
	readonly imports?: Imports | undefined;
	readonly exports?: Exports | undefined;
	readonly tellsWhoIsHere?: boolean;
	readonly sharesViews?: Right | undefined;
	readonly open?: { readonly [field in string]?: readonly unknown[] } | undefined;
	readonly narrows?: ((person: never) => boolean | object | undefined) | undefined;
	readonly erases?: Command | undefined;
	readonly between?: readonly [string, string] | undefined;
}

export interface ResourceClass<
	Name extends string,
	S extends RecordSchema,
	R,
	Q extends Reads,
	F extends string,
	O extends string,
	C extends AnyAction | undefined,
	U extends AnyAction | undefined,
	A extends readonly AnyAction[],
	Person,
	L extends string,
	D extends string,
	V extends AnyResource['filterAs'] = Record<never, never>,
	K extends Calendar | undefined = undefined,
	Ns extends readonly AnyLens[] = readonly AnyLens[],
	Ls extends readonly LateListOn[] = readonly []
> extends AnyResource {
	new (_: never): Declared<Ls, S, Name>;
	readonly resourceName: Name;
	readonly schema: S;
	readonly right: RightsOf<R>;
	readonly reads: Q;
	readonly title: FieldOf<S>;
	readonly filters: readonly F[];
	readonly filterAs: V;
	readonly sorts: readonly O[];
	readonly list: readonly L[];
	readonly detail: readonly D[];
	readonly calendar: K;
	readonly create: C;
	readonly update: U;
	readonly actions: A;
	readonly links: ReadonlyArray<Link<S>>;
	readonly access: { readonly [Field in string]?: Rule<Person, RecordOf<S>> };
	readonly lenses: Ns;
}

export type Note<S> = { note(record: RecordOf<S>): string }['note'];

type WaitsFor<S extends RecordSchema, F> = {
	readonly [Field in F & keyof RecordOf<S>]?: RecordOf<S>[Field];
};

type SortedBy<S, O> = [O] extends [never] ? 'id' & FieldOf<S> : O;

export const Resource = <
	const Name extends string,
	S extends RecordSchema,
	Q extends Reads,
	R = never,
	F extends FieldOf<S> = never,
	O extends FieldOf<S> = never,
	C extends RunsAlone | undefined = undefined,
	U extends RunsOnOne<S> | undefined = undefined,
	const A extends ReadonlyArray<RunsOn<S>> = readonly [],
	Person = unknown,
	L extends FieldOf<S> = FieldOf<S>,
	D extends FieldOf<S> = FieldOf<S>,
	const Ls extends readonly ListOn[] = readonly [],
	V extends AnyResource['filterAs'] = Record<never, never>,
	const K extends CalendarOptions<S> = never,
	const Ns extends ReadonlyArray<OwnLensOf<S>> = readonly []
>(
	resourceName: Name,
	options: {
		readonly noun?: Noun;
		readonly schema: S;
		readonly right: R & OneRightOrTwo<R>;
		readonly reads: Q & EachCarries<Q, R>;
		readonly title: FieldOf<S>;
		readonly subtitle?: FieldOf<S>;
		readonly search?: ReadonlyArray<FieldOf<S>>;
		readonly filters?: readonly F[] & FreeInAddress<F>;
		readonly filterAs?: V & EachFilters<V, F>;
		readonly filterGroups?: { readonly [title: string]: ReadonlyArray<NoInfer<F>> };
		readonly sorts?: readonly O[];
		readonly sort?: { readonly by: NoInfer<O>; readonly descending?: boolean };
		readonly ordered?: OwnOrder;
		readonly list?: readonly L[];
		readonly widths?: { readonly [Field in FieldOf<S>]?: number };
		readonly detail?: readonly D[];
		readonly editInList?: ReadonlyArray<EditableIn<S>>;
		readonly calendar?: K & CalendarChecked<K>;
		readonly note?: Note<S>;
		readonly sections?: Sections<S>;
		readonly group?: string;
		readonly inMenu?: boolean;
		readonly pinned?: boolean;
		readonly alsoCalled?: readonly string[];
		readonly inSearch?: boolean;
		readonly create?: C;
		readonly copies?: boolean;
		readonly update?: U & (U extends AnyAction ? Named<U, NameOf<C>> : unknown);
		readonly actions?: A & NamedOnce<A, NameOf<C> | NameOf<U>>;
		readonly links?: ReadonlyArray<Link<S>>;
		readonly lists?: Ls & EachRefers<Ls, S, Name>;
		readonly person?: Context.Key<unknown, Person>;
		readonly access?: { readonly [Field in keyof S['fields']]?: Rule<Person, RecordOf<S>> };
		readonly checks?: RecordChecks;
		readonly lenses?: Ns;
		readonly waits?: WaitsFor<S, NoInfer<F>>;
		readonly open?: Open<S, NoInfer<F>, NoInfer<V>>;
		readonly narrows?: (person: Person) => boolean;
	}
): ResourceClass<Name, S, R, Q, F, SortedBy<S, O>, C, U, A, Person, L, D, V, CalendarIn<K>, Ns> => {
	const fields: readonly string[] = Object.keys(options.schema.fields);
	const right = options.right as Right | RightPair;
	const resource = declare({
		kind: 'Resource' as const,
		resourceName,
		noun: options.noun ?? nounOf(resourceName),
		schema: options.schema,
		right: ('list' in right ? right : { list: right, record: right }) as RightsOf<R>,
		reads: options.reads,
		title: options.title,
		subtitle: options.subtitle,
		search: options.search ?? [],
		filters: options.filters ?? [],
		filterAs: (options.filterAs ?? {}) as V,
		ownFilters: (options as Partial<Pick<AnyResource, 'ownFilters'>>).ownFilters ?? {},
		filterGroups: options.filterGroups ?? {},
		sorts: [
			...new Set([
				...(options.sort ? [options.sort.by] : []),
				...(options.sorts?.length ? options.sorts : ['id'])
			])
		] as readonly string[] as ReadonlyArray<SortedBy<S, O>>,
		sort: options.sort,
		ordered: options.ordered,
		list: options.list ?? (fields as readonly L[]),
		widths: options.widths ?? {},
		detail: options.detail ?? (fields as readonly D[]),
		editInList: options.editInList ?? [],
		calendar: calendarOf(resourceName, options.calendar) as CalendarIn<K>,
		note: options.note,
		sections: (options.sections ?? {}) as AnySections,
		group: options.group,
		inMenu: options.inMenu ?? true,
		pinned: options.pinned ?? false,
		alsoCalled: options.alsoCalled ?? [],
		inSearch: options.inSearch ?? true,
		create: options.create as C,
		copies: options.copies ?? false,
		update: options.update as U,
		actions: options.actions ?? ([] as readonly AnyAction[] as A),
		links: options.links ?? [],
		lists: options.lists ?? [],
		access: options.access ?? {},
		checks: options.checks ?? NO_CHECKS,
		lenses: options.lenses ?? ([] as readonly AnyLens[] as Ns),
		waits: options.waits,
		open: options.open,
		narrows: options.narrows
	});
	if (CHECKED) checkResource(resource);
	checkRights(resource);
	return resource;
};

export const ownFilterIn = ({ ownFilters }: Pick<AnyResource, 'ownFilters'>, name: string) =>
	Object.hasOwn(ownFilters, name) ? ownFilters[name] : undefined;

type FilterSetup = Pick<AnyResource, 'schema' | 'filterAs'>;

export const narrowingIn = ({ schema, filterAs }: FilterSetup, field: string) => {
	const held = schema.fields[field];
	return held && !filterAs[field] ? narrowingOf(held) : null;
};

export const chosenFrom = (resource: FilterSetup, field: string): Schema.Constraint | undefined => {
	const { schema, filterAs } = resource;
	const held = schema.fields[field] ?? Schema.Never;
	const narrowing = narrowingIn(resource, field);
	if (narrowing !== 'time') return narrowing ? undefined : (filterAs[field] ?? held);
	return TimeWord.annotate({ title: fieldOf(field, held).title, admin: { kind: 'when' } });
};

export const filterValueOf = (
	{ schema, filterAs }: FilterSetup,
	field: string,
	format: Format = 'sent'
): Schema.Constraint => {
	const held = schema.fields[field] ?? Schema.Never;
	const own = filterAs[field];
	if (!own) return valueOf(held, format);
	return acceptsNull(held) || acceptsNull(own) ? orEmpty(own, format) : own;
};

export const takes = (resource: FilterSetup, field: string, values: readonly unknown[]) =>
	values.every(Schema.is(Schema.toType(filterValueOf(resource, field, 'asked'))));

export const filterableIn = ({
	schema,
	filters,
	lens
}: Pick<AnyResource, 'schema' | 'filters' | 'lens'>): readonly string[] =>
	lens?.kind === 'OwnLens' ? lens.filters : [...new Set([...filters, ...referencesIn(schema)])];

export const askableIn = (
	resource: Pick<AnyResource, 'schema' | 'filters' | 'calendar'>
): readonly string[] => [
	...new Set([...filterableIn(resource), ...(resource.calendar?.asks ?? [])])
];

export const actionsOf = ({
	create,
	update,
	actions,
	ordered
}: AnyResource): readonly AnyAction[] =>
	[create, update, ...actions, ordered?.move].filter((action) => action !== undefined);

export interface ListOnRecord {
	readonly name: string;
	readonly resource: AnyResource;
	readonly through: string;
}

export const listsOf = memoize(({ lists }: AnyResource): readonly ListOnRecord[] => {
	const found = lists.map(({ of, through }) => ({ resource: of(), through }));
	return found.map((list) => {
		const { resourceName } = list.resource;
		const name = `${resourceName.charAt(0).toLowerCase()}${resourceName.slice(1)}`;
		const isAlone = found.filter(({ resource }) => resource === list.resource).length === 1;
		return { ...list, name: isAlone ? name : `${name}.${list.through}` };
	});
});

export const checkLists = (resource: AnyResource, among: readonly AnyResource[]) => {
	const { resourceName, schema } = resource;
	const lists = listsOf(resource);
	for (const { resource: other, through } of lists) {
		if (!among.includes(other))
			refuse(`${resourceName} lists ${other.resourceName}, which is no resource of the panel`);
		if (targetOf(other.schema.fields[through]) !== schema)
			refuse(listMistake(through, other.resourceName, resourceName));
	}
	const twice = repeatedIn(lists.map(({ name }) => name));
	if (twice) refuse(`${resourceName} lists ${twice} twice`);
};

export const mayRead = (
	{ right }: AnyResource,
	read: keyof Reads,
	holds: (right: Right) => boolean
) => NEEDS[read].every((needed) => holds(right[needed]));

export const mayExport = (resource: AnyResource, holds: (right: Right) => boolean) =>
	resource.exports !== undefined &&
	mayRead(resource, 'list', holds) &&
	holds(resource.exports.right);

export const mayShareViews = (
	{ sharesViews }: Pick<AnyResource, 'sharesViews'>,
	holds: (right: Right) => boolean
) => sharesViews !== undefined && holds(sharesViews);

export const mayImport = ({ imports }: AnyResource, holds: (right: Right) => boolean) =>
	imports !== undefined && imports.command.middleware.every(holds);

export const ARCHIVED_AT = 'archivedAt';
export const LIST_PLACE = 'listPlace';

export const marksArchived = ({ schema }: Pick<AnyResource, 'schema'>) => {
	const mark = schema.fields['archived'];
	return mark !== undefined && outlineOf('archived', mark).as === 'archived';
};

export const showsArchived = ({ archived }: { readonly archived?: readonly unknown[] }) =>
	archived?.length === 1 && archived[0] === true;

export const startOrder = (
	{ sorts, sort, lens, ordered }: Pick<AnyResource, 'sorts' | 'sort' | 'lens' | 'ordered'>,
	filters: { readonly [field in string]?: readonly unknown[] } = {}
) => {
	if (showsArchived(filters) && sorts.includes(ARCHIVED_AT))
		return { by: ARCHIVED_AT, descending: true };
	const within = ordered?.within;
	if (within && filters[within]?.length === 1 && sorts.includes(LIST_PLACE))
		return { by: LIST_PLACE, descending: false };
	const [by = 'id'] = sorts;
	const start = lens?.sort ?? sort;
	return { by, descending: start?.by === by && start.descending === true };
};

export const checkAsked = (name: string, resource: AnyResource) => {
	const { schema, title, search, filters, sorts, access, lens } = resource;
	if (!lens?.sort && sorts.every((field) => access[field]?.hidden))
		refuse(
			`Every sort of ${name} has an access rule, so a person may be left without an order. Add a sort that everybody may see, such as id.`
		);
	const taken = filters.find((field) => ADDRESS_PARTS.some((part) => part === field));
	if (taken) refuse(filterMistake(taken));
	const dotted = filters.find((field) => {
		const chosen = chosenFrom(resource, field);
		const isOptional = acceptsNull(filterValueOf(resource, field));
		return isOptional && chosen && literalsOf(chosen.ast).includes(PRESENT);
	});
	if (dotted)
		refuse(
			`${name} has a choice ${PRESENT} in ${dotted}, and the address needs it for "has a value". Give the choice another name`
		);
	const plain = [title, ...sorts].find((field) => {
		const held = schema.fields[field];
		return held && (linesOf(held) || holdsEntries(held));
	});
	if (plain)
		refuse(
			`${name} names or sorts its records by ${plain}, and this field holds several texts. Use another field for the title and the sorts`
		);
	const file = [title, ...sorts].find((field) => fileIn(schema.fields[field]));
	if (file)
		refuse(
			`${name} names or sorts its records by ${file}, and this field holds a file. Use another field for the title and the sorts`
		);
	const asked = [title, ...search, ...filters, ...sorts];
	const secret = asked.find((field) => secretIn(schema.fields[field]));
	if (secret)
		refuse(
			`${name} searches, filters, sorts or names its records by ${secret}, and this field holds a secret. The server alone can read it, so use another field`
		);
	const parts = asked.find((field) => partsIn(schema.fields[field]));
	if (parts)
		refuse(
			`${name} searches, filters, sorts or names its records by ${parts}, and this field holds parts. Use a field of the record, or make each part a record of its own`
		);
};

const needsChoices = (what: string, owner: string, resourceName: string) =>
	`The ${what} of ${owner} is chosen from other records, so the reads of ${resourceName} need the query choices`;

const checkGroups = ({ resourceName, schema, filters, filterAs, filterGroups }: AnyResource) => {
	const [taken] = Object.keys(filterGroups).filter((title) => title in schema.fields);
	if (taken)
		refuse(`A group of filters of ${resourceName} is named ${taken}, as one of its fields`);
	const grouped = Object.values(filterGroups).flatMap((fields = []) => fields);
	const stray = grouped.find((field) => !filters.includes(field));
	if (stray)
		refuse(
			`The field ${stray} of ${resourceName} is in a group and is no filter, so add it to filters`
		);
	const unfit = grouped.find((field) => {
		const held = schema.fields[field];
		return !held || filterAs[field] || outlineOf(field, held).kind !== 'boolean';
	});
	if (unfit)
		refuse(`The filter ${unfit} of ${resourceName} is no yes or no, so it cannot be in a group`);
	const twice = repeatedIn(grouped);
	if (twice) refuse(`The filter ${twice} of ${resourceName} is in a group twice`);
};

const checkFiles = (resourceName: string, schema: RecordSchema, action: AnyAction) => {
	const { actionName, on, given } = action;
	for (const [input, setup] of filesAskedIn(action)) {
		if (!fileFieldFor(schema, input, setup))
			refuse(
				`The input ${input} of ${actionName} takes a file for no field of ${resourceName}. Give the input the name of the field, or its schema`
			);
		if (!on && !Object.values(given).includes(NewId))
			refuse(
				`The input ${input} of ${actionName} takes a file for no record. Name the schema of the record with on, or give the new one its id with NewId`
			);
	}
};

const checkSecrets = (resourceName: string, { fields }: RecordSchema, action: AnyAction) => {
	const [input] = askedFields(action).find(([, schema]) => secretIn(schema)) ?? [];
	if (input !== undefined && secretsIn(fields).length === 0)
		refuse(
			`The input ${input} of ${action.actionName} takes a secret, and no field of ${resourceName} holds one. Declare the field with Admin.Secret`
		);
};

export const DUPLICATE = 'Duplicate';

const checkCopies = ({ resourceName, schema, create, copies }: AnyResource) => {
	const inputs = create ? inputOutlinesOf(create, schema) : [];
	if (copies && !inputs.some(({ id }) => id in schema.fields))
		refuse(`${resourceName} has copies, so its create action needs an input named like a field`);
};

export const checkRights = (resource: AnyResource) => {
	const { reads, right } = resource;
	for (const read of Struct.keys(NEEDS)) {
		const query = reads[read];
		if (query) for (const needed of NEEDS[read]) checkCarries(query, right[needed]);
	}
	for (const { command, right } of actionsOf(resource)) checkCarries(command, right);
};

export const checkResource = (resource: AnyResource) => {
	const { resourceName, schema, reads, filters, filterAs } = resource;
	const chosen = filters.find((field) => {
		const held = schema.fields[field] ?? Schema.Never;
		return relationOf(held) !== undefined || kindSetFor(held) === 'tags';
	});
	if (chosen && !reads.choices)
		refuse(needsChoices(`filter ${chosen}`, resourceName, resourceName));
	const stray = Object.keys(filterAs).find((field) => !filters.includes(field));
	if (stray) refuse(strayMistake(stray));
	checkGroups(resource);
	for (const [field, text] of Object.entries(schema.fields)) {
		const mistake = languagesMistake(text);
		if (mistake) refuse(`The field ${field} of ${resourceName} ${mistake}`);
	}
	checkAsked(resourceName, resource);
	checkSubtitle(resource);
	checkSections(resourceName, resource.sections);
	checkLinks(resourceName, resource);
	const unknown = Object.keys(reads).find((read) => !(read in NEEDS));
	if (unknown) refuse(`A resource has no read named ${unknown}`);
	const actions = actionsOf(resource);
	for (const action of actions) {
		if (action.kind !== 'Action')
			refuse(
				`An action of ${resourceName} is no action. A spread copies nothing from a class, so declare it with Admin.Action.`
			);
		checkAction(action);
		checkSections(action.actionName, action.sections);
		checkFiles(resourceName, schema, action);
		checkSecrets(resourceName, schema, action);
		const relations = inputOutlinesOf(action, schema).filter(({ relation }) => relation);
		const suggested = relations.find(({ id }) => id in action.suggests);
		if (suggested)
			refuse(
				`The input ${suggested.id} of ${action.actionName} is chosen from other records, so the action cannot suggest a value for it`
			);
		const [picked] = reads.choices ? [] : relations;
		if (picked) refuse(needsChoices(`input ${picked.id}`, action.actionName, resourceName));
	}
	for (const { actionName, undoneBy, on, answer, removes } of actions) {
		if (!undoneBy) continue;
		const why = !on
			? 'it runs on no record. Leave undoneBy out or give it on'
			: answer
				? 'its answer takes the place of the message with "Undo". Leave one of the two out'
				: removes && 'it removes the record from the page. Leave one of the two out';
		if (why) refuse(`${actionName} names ${undoneBy.tag} in undoneBy, but ${why}`);
		const back = actions.find(({ command }) => command === undoneBy);
		if (!back?.on)
			refuse(
				`${actionName} is undone by ${undoneBy.tag}, and no action of ${resourceName} on a record sends it. Declare one`
			);
	}
	checkUsedWords(resource, actions);
	checkEdits(resource);
	checkCalendar(resource);
	checkCopies(resource);
	const names = actions.map(({ actionName }) => actionName);
	const twice = repeatedIn(resource.copies ? [DUPLICATE, ...names] : names);
	if (twice) refuse(`Two actions are named ${twice}`);
};

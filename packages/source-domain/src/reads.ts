import * as Domain from '@alchemy.run/domain';
import type { Waitable } from '@alchemy.run/domain/Query';
import * as Schema from 'effect/Schema';
import {
	After,
	Available,
	AvailableIn,
	choiceOf,
	Deletion,
	filterableIn,
	filterOf,
	ForEach,
	HistoryEntry,
	holdsReferences,
	isOwn,
	PageSize,
	narrowingOf,
	offersIn,
	offersUsedIn,
	referencesIn,
	secretsIn,
	TallyWithEach,
	TimeZone,
	type Last,
	type Trend,
	useIn,
	withArticle,
	type AnyAction,
	type AnyLens,
	type AnyResource,
	type AvailableAlone,
	type Counted,
	type Filtered,
	type Found,
	type Listing,
	type Noun,
	type Offers,
	type OwnFilter,
	type OwnLens,
	type PlacedPage,
	type RecordSchema,
	type Right,
	type RightPair,
	type RightsOf,
	Stay
} from '#repo/core/internal';
import { FILE_PASTS } from './attaching.ts';
import { except } from './chosen-ids.ts';
import { KEPT, kindOf, partOf } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { CursorRefused, FieldUnseen, LensMissing, ListFilling, RecordHidden } from './refusals.ts';
import { onlyThese, StrictQuery } from './strict.ts';
import type { AnyEvent, Listed, Origin } from './origin.ts';

const Cursor = Schema.NullOr(Schema.String);

class RecordTouched extends Domain.Event('RecordTouched') {}

export const guards = <Rights extends readonly Right[]>(...rights: Rights) =>
	[...new Set(rights)] as unknown as Rights;

export const viewsOf = <const N extends string, Session extends Right, R extends Right | RightPair>(
	name: N,
	session: Session,
	rights: RightsOf<R>,
	{
		aggregate,
		archives,
		attaching,
		begins,
		empties,
		link,
		readings,
		recordOf,
		sighted,
		version
	}: Origin & { readonly version: number }
) => {
	const { aggregateName } = aggregate;
	const from = [aggregate] as const;
	const keyOf = {
		[aggregateName]: ({ event }: { readonly event: AnyEvent }) => recordOf(event).id
	} as never;
	const release = version === 0 ? '' : String(version);
	const keepsLog = archives || empties !== undefined;
	const silent: readonly string[] = attaching ? FILE_PASTS.map((past) => attaching[past].tag) : [];
	const tags = aggregate.definition.events.map(({ tag }) => tag);
	const each = (handler: unknown) =>
		silent.length === 0
			? { [aggregateName]: handler }
			: Object.fromEntries(
					tags.filter((tag) => !silent.includes(tag)).map((tag) => [tag, handler])
				);
	const quiet = Object.fromEntries(silent.map((tag) => [tag, () => undefined]));
	const Log = Domain.View(`${name}Log${keepsLog ? '' : release}` as `${N}Log`, {
		from,
		rejects: [RecordHidden],
		key: Schema.String,
		keyOf,
		state: Schema.NullOr(sighted.schema as unknown as Schema.Codec<object>),
		initial: null,
		evolve: each((held: unknown, event: AnyEvent) => {
			if (event._tag === readings?.SecretShown.tag) return held;
			if (!empties || 'record' in event) return recordOf(event);
			return event._tag === empties.Emptied.tag ? held : null;
		}) as never,
		...(silent.length > 0 && { emit: quiet as never })
	});
	const Changes = Domain.View(`${name}Changes` as `${N}Changes`, {
		from,
		middleware: guards(session, (rights as RightPair).record as RightsOf<R>['record']),
		rejects: [RecordHidden],
		key: Schema.String,
		keyOf,
		state: Schema.Int,
		initial: 0,
		evolve: each((count: number) => count + 1) as never,
		events: [RecordTouched],
		emit: { ...each(() => new RecordTouched()), ...quiet } as never
	});
	const { events } = aggregate.definition;
	const keyed = (begins === undefined ? { key: Schema.String, keyOf } : { key: aggregate }) as {
		readonly key: typeof aggregate;
	};
	const hearing = <const Named extends string>(
		named: Named,
		release: string,
		on: readonly Domain.Event.Any[] = events
	) => Domain.Projection(`${named}${release}` as Named, { from, ...keyed, on });
	const [rows, past] = [`${name}Rows` as `${N}Rows`, `${name}Past`];
	const Rows = hearing(rows, release);
	const Past = link && hearing(past, release);
	const former = empties
		? Array.from({ length: version }, (_, at) =>
				(link ? [rows, past] : [rows]).map((named) =>
					hearing(named, at === 0 ? '' : String(at), [empties.Deleted, empties.Emptied])
				)
			).flat()
		: [];
	return { Log, Changes, Rows, Past, former };
};

const rowOf = ({ sighted: { schema } }: Origin, actions: readonly AnyAction[]) => ({
	record: partOf(schema),
	withheld: Schema.Array(Schema.String),
	locked: Schema.Array(Schema.String),
	labels: Schema.Record(Schema.String, Schema.String),
	deleted: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(Schema.String))),
	available: AvailableIn(actions.filter(({ on }) => on))
});

const toldOf = ({ title, choices }: OwnFilter) =>
	`${title}. ${Object.entries(choices)
		.map(([name, choice]) => `${name}: ${choice.title}.`)
		.join(' ')}`;

const filtersOf = (
	{ fields }: RecordSchema,
	filters: readonly string[],
	ownFilters: AnyResource['ownFilters'] = {}
) => {
	const asked = filters.map((field) => [field, filterOf(fields[field] ?? Schema.Never)]);
	const own = Object.values(ownFilters).flatMap((filter) =>
		filter
			? [[filter.filterName, filterOf(choiceOf(filter)).annotate({ description: toldOf(filter) })]]
			: []
	);
	return onlyThese(Object.fromEntries([...asked, ...own]) as Schema.Struct.Fields);
};

export const filteredBy = <R extends AnyResource>({
	origin,
	shape,
	takesLens,
	ownFilters
}: Listed) => {
	const { schema } = origin.sighted;
	const lens = Schema.optionalKey(Schema.String);
	return {
		...((takesLens && { lens }) as { readonly lens: typeof lens }),
		search: Schema.String,
		filters: filtersOf(
			schema,
			filterableIn({ schema, filters: shape.filters }),
			ownFilters
		) as unknown as Schema.Codec<Filtered<R>['filters']>
	};
};

export const filteredByOwn = ({ lensId, schema, search, filters }: OwnLens) => ({
	lens: Schema.Literal(lensId),
	search: search ? Schema.String : Schema.Literal(''),
	filters: filtersOf(schema, filters) as unknown as Schema.Codec<Filtered<AnyResource>['filters']>
});

export const askedOf = (listed: Listed, lenses: readonly AnyLens[]) => {
	const own = lenses.filter(isOwn);
	const { lens, ...others } = filteredBy(listed);
	const names = own.map(({ lensId }) => lensId);
	const ofRecords = Schema.String.check(
		Schema.makeFilter(
			(name) =>
				!names.includes(name) ||
				`${name} has rows of its own, and takes the search and the filters that it offers`
		)
	);
	return [
		...own.map(filteredByOwn),
		{ ...others, ...(lens && { lens: Schema.optionalKey(ofRecords) }) }
	];
};

const figuresOf = (
	numbers: readonly string[],
	times: readonly string[],
	throughs: readonly string[]
) => {
	const measured = Schema.optionalKey(Schema.Literals(numbers));
	const by = Schema.Literals(times);
	const isMeasured = numbers.length > 0 && times.length > 0;
	return {
		...(numbers.length > 0 && { sum: measured, average: measured }),
		...(isMeasured && {
			last: Schema.optionalKey(Schema.Struct({ of: Schema.Literals(numbers), by }))
		}),
		...(times.length > 0 && {
			trend: Schema.optionalKey(Schema.Struct({ by, zone: TimeZone }))
		}),
		...(throughs.length > 0 && {
			each: Schema.optionalKey(
				Schema.Struct({
					...ForEach.fields,
					through: Schema.Literals(throughs),
					by: Schema.optionalKey(by)
				})
			)
		})
	} as unknown as {
		readonly sum: Schema.optionalKey<Schema.String>;
		readonly average: Schema.optionalKey<Schema.String>;
		readonly last: Schema.optionalKey<typeof Last>;
		readonly trend: Schema.optionalKey<typeof Trend>;
		readonly each: Schema.optionalKey<typeof ForEach>;
	};
};

export const sortedBy = <R extends AnyResource>({ shape }: Listed) => ({
	sort: Schema.Struct({
		by: Schema.Literals(shape.sorts),
		descending: Schema.Boolean
	}) as unknown as Schema.Codec<Listing<R>['sort']>
});

const offeredText = (schema: RecordSchema) => {
	const offers = Object.entries(offersIn(schema));
	if (offers.length === 0) return '';
	const named = offers.map(([path, { follows = [] }]) =>
		follows.length === 0 ? path : `${path} with ${follows.join(' and ')}`
	);
	return ` For ${named.join(', ')}, send follows with these values, and {} for a field without any, to get only the records that a save accepts. Leave follows out to get those that a stored record may name.`;
};

const usedText = ({ fields }: RecordSchema) => {
	const used = offersUsedIn(fields);
	return used.length === 0
		? ''
		: ` For ${used.join(', ')}, it is up to eight texts in use that contain the search, the most used first, and none for an empty search.`;
};

const copiesOf = (schema: RecordSchema) => Object.keys(useIn(schema).derives);

const copiedText = (schema: RecordSchema) => {
	const copies = copiesOf(schema);
	return copies.length === 0
		? ''
		: ` For a chosen record, brings has its values for ${copies.join(' and ')}. The server copies them at the save, and nobody sends them.`;
};

const suggestedText = (suggests: Listed['suggests']) => {
	const filled = Object.keys(suggests).filter((field) => typeof suggests[field] === 'string');
	return filled.length === 0
		? ''
		: ` For a chosen record, brings has a first value for ${filled.join(' and ')}. A form fills it in, and you can send it or another one.`;
};

const OTHER = { other: Schema.optionalKey(Schema.String) };
export type OtherSide = typeof OTHER;

export const queriesOf = <
	R extends AnyResource,
	const N extends string,
	Session extends Right,
	Rights extends RightPair,
	Other extends Schema.Struct.Fields = Record<never, never>
>(
	name: N,
	session: Session,
	rights: Rights,
	{
		noun: { one, other },
		listed,
		views,
		actions,
		references,
		listReads,
		offers
	}: {
		readonly noun: Noun;
		readonly listed: Listed;
		readonly views: { readonly Log: Domain.View.Any; readonly Rows: Domain.Projection.Any };
		readonly actions: readonly AnyAction[];
		readonly references: () => readonly Domain.Projection.Any[];
		readonly listReads: () => readonly Domain.Projection.Any[];
		readonly offers: () => readonly Domain.Projection.Any[];
	}
) => {
	const { origin, shape } = listed;
	const { schema } = origin.sighted;
	const row = rowOf(origin, actions);
	const asked = filterableIn({ schema, filters: shape.filters });
	const plain = asked.filter((field) => {
		const held = schema.fields[field];
		const kind = held && kindOf(held);
		return kind && kind !== 'number';
	});
	const isTime = (field: string) => narrowingOf(schema.fields[field] ?? Schema.Never) === 'time';
	const numbers = Object.keys(schema.fields).filter((field) => {
		const held = schema.fields[field];
		return held && kindOf(held) === 'number' && !isTime(field) && !(field in KEPT);
	});
	const times = asked.filter(isTime);
	const throughs = referencesIn(schema).filter(
		(field) => !holdsReferences(schema.fields[field] ?? Schema.Never)
	);
	const figured = [
		numbers.length > 0 ? ' sum and average take a field with a number.' : '',
		numbers.length > 0 && times.length > 0
			? ' last gives the newest value of a number by a time, and with a trend the newest of each step. With a trend and no days in the filter, it gives each of the last 200 values.'
			: '',
		times.length > 0 ? ' trend gives the number of each day, week or month.' : '',
		throughs.length > 0
			? ' each gives, for every id in ids, the number of the records whose field through points at it, or their sum.'
			: '',
		throughs.length > 0 && times.length > 0
			? ' With by in each, it gives the last seven days of them by that time.'
			: ''
	].join('');
	const filters = filteredBy<R>(listed);
	const sorted = { ...filters, ...sortedBy<R>(listed), take: PageSize };
	const [listRight, recordRight]: readonly [Rights['list'], Rights['record']] = [
		rights.list,
		rights.record
	];
	const forList = guards(session, listRight, recordRight);
	const forTotals = guards(session, listRight);
	const forRecord = guards(session, recordRight);
	const waitingFor = (shown: () => readonly Waitable[], ...own: readonly Waitable[]) => ({
		get waitsFor(): readonly Waitable[] {
			return [...new Set([...own, ...shown()])];
		}
	});
	const listWaits = waitingFor(listReads, views.Rows);
	const define = <D extends object>(definition: D, waits: ReturnType<typeof waitingFor>) =>
		Object.defineProperties(definition, Object.getOwnPropertyDescriptors(waits)) as D &
			typeof waits;

	const searched = shape.search.length > 0 ? ` The search reads ${shape.search.join(', ')}.` : '';

	return {
		list: StrictQuery(
			`${name}Page` as `${N}Page`,
			define(
				{
					middleware: forList,
					input: { ...sorted, after: After },
					success: Schema.Struct({
						entries: Schema.Array(Schema.Struct(row)),
						previous: Cursor,
						before: Cursor,
						next: Cursor
					}) as unknown as Schema.Codec<PlacedPage<R>, unknown>,
					rejects: [CursorRefused, FieldUnseen, LensMissing] as const
				},
				listWaits
			),
			{
				description: FOR_TOOLS
					? `The ${other} that match the search and the filters, a page at a time.${searched} Send null as after for the first page, and next of a page for the one behind it. A number skips that many ${other}, and { before } with before of a page gives the one in front of it.`
					: ''
			}
		),
		total: StrictQuery(
			`${name}Count` as `${N}Count`,
			define(
				{
					middleware: forTotals,
					input: { ...filters, except },
					success: Schema.Int,
					rejects: [FieldUnseen, LensMissing] as const
				},
				listWaits
			),
			{
				description: FOR_TOOLS
					? `The number of ${other} that match the search and the filters.${searched} except takes the ids of up to 1,000 ${other} that will not count.`
					: ''
			}
		),
		tally: StrictQuery(
			`${name}Tally` as `${N}Tally`,
			define(
				{
					middleware: forList,
					input: {
						...filters,
						by: Schema.NullOr(Schema.Literals(plain)) as unknown as Schema.Codec<Counted<R>['by']>,
						...figuresOf(numbers, times, throughs)
					},
					success: TallyWithEach,
					rejects: [FieldUnseen, LensMissing, ListFilling] as const
				},
				listWaits
			),
			{
				description: FOR_TOOLS
					? `The number of ${other} that match the search and the filters, for each value of the field that by names.${searched}${figured}`
					: ''
			}
		),
		lastPage: StrictQuery(
			`${name}LastPage` as `${N}LastPage`,
			define(
				{
					middleware: forList,
					input: sorted,
					success: Cursor,
					rejects: [FieldUnseen, LensMissing] as const
				},
				listWaits
			),
			{ description: FOR_TOOLS ? `The value of after for the last page of ${other}.` : '' }
		),
		record: StrictQuery(
			`${name}Details` as `${N}Details`,
			define(
				{
					middleware: forRecord,
					input: { id: Schema.String, past: Schema.optionalKey(Schema.Int) },
					success: Schema.NullOr(
						Schema.Struct({
							...row,
							removed: Schema.Boolean,
							archivedReferences: Schema.Record(Schema.String, Schema.Array(Schema.String)),
							deletion: Schema.optionalKey(Deletion),
							...(secretsIn(schema.fields).length > 0 && {
								secrets: Schema.optionalKey(Schema.Struct({ closed: Schema.Boolean }))
							}),
							history: Schema.Array(HistoryEntry),
							past: Schema.optionalKey(
								Schema.NullOr(
									Schema.Struct({
										values: row.record,
										labels: row.labels,
										stays: Schema.Array(Stay)
									})
								)
							)
						})
					) as unknown as Schema.Codec<Found<R> | null, unknown>
				},
				waitingFor(references, views.Log)
			),
			{
				description: FOR_TOOLS
					? `One ${one} with its history, or null if there is none with this id. Send the revision of an entry that opens as past, and past of the answer has the values of that day that this person can bring back, and in stays what keeps its value of today.`
					: ''
			}
		),
		available: Domain.Query(
			`${name}Actions` as `${N}Actions`,
			{
				middleware: forTotals,
				success: Available(
					actions.filter(({ on }) => !on).map(({ actionName }) => actionName)
				) as unknown as Schema.Codec<AvailableAlone<R>, unknown>
			},
			{
				description: FOR_TOOLS
					? `The actions that need no chosen ${one}, and whether they are open.`
					: ''
			}
		),
		choices: StrictQuery(
			`${name}Choices` as `${N}Choices`,
			define(
				{
					middleware: forRecord,
					input: {
						field: Schema.String,
						search: Schema.String,
						follows: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
						chosen: Schema.optionalKey(Schema.String),
						...((origin.link ? OTHER : {}) as unknown as Other)
					},
					success: Schema.Struct({
						entries: Schema.Array(
							Schema.Struct({
								id: Schema.String,
								label: Schema.String,
								note: Schema.optionalKey(Schema.String),
								detail: Schema.optionalKey(Schema.Json),
								...(origin.link && { taken: Schema.optionalKey(Schema.Literal(true)) }),
								...(Object.values({
									...useIn(origin.sighted.schema).derives,
									...listed.suggests
								}).some((from) => typeof from === 'string') && {
									brings: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json))
								})
							})
						),
						complete: Schema.Boolean
					}) as unknown as Schema.Codec<Offers, unknown>,
					rejects: [FieldUnseen] as const
				},
				waitingFor(offers)
			),
			{
				description: FOR_TOOLS
					? `What a field of ${withArticle(one)} can hold: the records that it can point at, each with its id, its name and the field below its name as detail, or the tags in use. Send the id of one record as chosen to ask whether the field can keep it.${origin.link ? ' Send the id of the record on the other side as other, and taken tells which ones it is linked with.' : ''}${offeredText(origin.sighted.schema)}${usedText(origin.sighted.schema)}${copiedText(origin.sighted.schema)}${suggestedText(listed.suggests)}`
					: ''
			}
		)
	};
};

export interface Asked<
	R extends AnyResource,
	N extends string,
	Session extends Right,
	Rights extends RightPair,
	Other extends Schema.Struct.Fields
> {
	readonly resource: R;
	readonly name: N;
	readonly session: Session;
	readonly rights: Rights;
	readonly other: Other;
}
type AnyAsked = Asked<AnyResource, string, Right, RightPair, Schema.Struct.Fields>;
type Queries<A extends AnyAsked> = ReturnType<
	typeof queriesOf<A['resource'], A['name'], A['session'], A['rights'], A['other']>
>;
type QueryOf<A extends AnyAsked, Read extends keyof Queries<A>> = Queries<A>[Read];

export interface PageQuery<A extends AnyAsked> extends QueryOf<A, 'list'> {
	readonly queryName: `${A['name']}Page`;
}
export interface CountQuery<A extends AnyAsked> extends QueryOf<A, 'total'> {
	readonly queryName: `${A['name']}Count`;
}
export interface TallyQuery<A extends AnyAsked> extends QueryOf<A, 'tally'> {
	readonly queryName: `${A['name']}Tally`;
}
export interface LastPageQuery<A extends AnyAsked> extends QueryOf<A, 'lastPage'> {
	readonly queryName: `${A['name']}LastPage`;
}
export interface DetailsQuery<A extends AnyAsked> extends QueryOf<A, 'record'> {
	readonly queryName: `${A['name']}Details`;
}
export interface ActionsQuery<A extends AnyAsked> extends QueryOf<A, 'available'> {
	readonly queryName: `${A['name']}Actions`;
}
export interface ChoicesQuery<A extends AnyAsked> extends QueryOf<A, 'choices'> {
	readonly queryName: `${A['name']}Choices`;
}
export interface QueriesFor<A extends AnyAsked> {
	readonly list: PageQuery<A>;
	readonly total: CountQuery<A>;
	readonly tally: TallyQuery<A>;
	readonly lastPage: LastPageQuery<A>;
	readonly record: DetailsQuery<A>;
	readonly available: ActionsQuery<A>;
	readonly choices: ChoicesQuery<A>;
}

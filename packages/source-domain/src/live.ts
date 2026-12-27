import type * as Domain from '@alchemy.run/domain';
import type { ProjectionKey } from '@alchemy.run/domain/Projection';
import type { QueryKey } from '@alchemy.run/domain/Query';
import type { Mode, ValidatorKey } from '@alchemy.run/domain/Read';
import type { Host, ViewKey } from '@alchemy.run/domain/View';
import type * as Schema from 'effect/Schema';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import {
	availableAlone,
	availableOn,
	hiddenIn,
	inputsOf,
	isPeriod,
	labelIn,
	lengthOf,
	mayHide,
	rangeOf,
	spread,
	textsOf,
	wordsOf,
	type AnyResource,
	type When
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { historyOf } from './history.ts';
import { offersOf, referencesOf, type AnyEvent, type Listed } from './origin.ts';
import type { Cell } from './paging.ts';
import { offeredTo } from './references.ts';
import { FieldUnseen, RecordHidden } from './refusals.ts';
import {
	isInSight,
	lockedFor,
	rowsFor,
	seenPartOf,
	withheldFrom,
	type AnyRecord,
	type AnySighted,
	type Where
} from './sight.ts';
import { openTable, RecordStore, type Order, type Selection, type Table } from './store.ts';
import { tallyOf } from './tally.ts';

type Person = { readonly id: string; readonly name: string };
type Rows = Table<AnyRecord>;

interface Declared {
	readonly toLayer: (build: unknown, options?: Domain.Projection.Options) => Layer.Layer<never>;
}

export interface Declarations {
	readonly Log: unknown;
	readonly Changes: unknown;
	readonly Rows: unknown;
	readonly reads: { readonly [read in keyof AnyResource['reads']]-?: unknown };
	readonly version: number;
}

type Served<N extends string> =
	| ValidatorKey<`${N}Log`>
	| ValidatorKey<`${N}Changes`>
	| ProjectionKey<`${N}Rows`>
	| QueryKey<`${N}Page`>
	| QueryKey<`${N}Count`>
	| QueryKey<`${N}Tally`>
	| QueryKey<`${N}LastPage`>
	| QueryKey<`${N}Details`>
	| QueryKey<`${N}Actions`>
	| QueryKey<`${N}Choices`>;

interface Filtered {
	readonly search: string;
	readonly filters: Readonly<Record<string, unknown>>;
}

interface Sorted extends Filtered {
	readonly sort: Order;
	readonly take: number;
}

const FIRST_CHOICES = 50;
const WITHOUT_COMMAND_IDS: readonly Mode[] = ['get', 'watch'];

const isGiven = (value: unknown) => value !== null && value !== undefined;

const termIn = (search: string) => search.trim().toLowerCase();

const textOf = (record: AnyRecord, field: string) => String(record[field] ?? '');

const titleIn = ({ origin, title }: Listed, record: AnyRecord) => {
	const languages = textsOf(origin.sighted.schema.fields[title]);
	return languages.length > 0 ? labelIn(languages, record[title]) : textOf(record, title);
};

const byTitle = (title: string, term: string): Pick<Selection<AnyRecord>, 'search'> =>
	term === '' ? {} : { search: { term, fields: [title], refers: {} } };

const implement = (
	declared: unknown,
	build: Effect.Effect<unknown, never, unknown>,
	options?: Domain.Projection.Options
) => (declared as Declared).toLayer(build, options);

export const liveOf = <N extends string>(
	{ person: asking, holds }: Setup<never, never>,
	listed: Listed,
	{ Log, Changes, Rows, reads, version }: Declarations,
	resource: AnyResource
) => {
	const { origin, shape } = listed;
	const { recordOf } = origin;
	const sighted: AnySighted = {
		schema: origin.sighted.schema,
		sees: origin.sighted.sees,
		get access() {
			return resource.access;
		}
	};
	const { aggregateName } = origin.aggregate;
	const person = asking as unknown as Effect.Effect<Person>;
	const log = Log as unknown as Effect.Effect<
		Host<AnyRecord, typeof Schema.String, AnyEvent>,
		never,
		ViewKey<`${N}Log`>
	>;
	const isOpen = ({ resource }: Listed, person: Person) =>
		holds(person as never)(resource().right.record);
	const isNamed = (target: Listed, person: Person) =>
		isOpen(target, person) && !mayHide(target.resource(), person)(target.title);
	const latestIn = (host: Effect.Success<typeof log>, id: string) =>
		Effect.map(Effect.orDie(host.get(id)), (found) => Option.getOrUndefined(found));

	const build = Effect.gen(function* () {
		const compared = resource.update
			? inputsOf(resource.update, sighted.schema).flatMap(({ id }) =>
					id in sighted.schema.fields ? [id] : []
				)
			: [];
		const store = yield* RecordStore;
		const own = (yield* store.table(shape)) as unknown as Rows;
		const history = yield* log;
		const offers = yield* Effect.forEach(offersOf(listed), ({ field, target }) =>
			Effect.map(store.table(target.shape), (table) => ({
				field,
				target,
				table: table as unknown as Rows
			}))
		);
		const shown = referencesOf(listed).map(({ field }) => field);
		const references = offers.filter(({ field }) => shown.includes(field));

		const namesIn = Effect.fn(function* (person: Person, field: string, ids: readonly string[]) {
			const reference = references.find((each) => each.field === field);
			if (!reference || !isNamed(reference.target, person)) return new Map<string, string>();
			const { target, table } = reference;
			const found = yield* table.all({
				where: {
					AND: [rowsFor(target.origin.sighted, person), { id: { in: [...new Set(ids)] } }]
				}
			});
			return new Map(found.map((record) => [record.id, titleIn(target, record)]));
		});

		const namesFor = Effect.fn(function* (person: Person, records: readonly AnyRecord[]) {
			const names = new Map(
				yield* Effect.forEach(references, ({ field }) =>
					Effect.map(
						namesIn(
							person,
							field,
							records.map((record) => textOf(record, field))
						),
						(found) => [field, found] as const
					)
				)
			);
			return (record: AnyRecord, field: string) => names.get(field)?.get(textOf(record, field));
		});

		type NameOf = Effect.Success<ReturnType<typeof namesFor>>;

		const rowFor = (person: Person, record: AnyRecord, nameOf: NameOf, now: number) => {
			const withheld = withheldFrom(sighted, person, record);
			return {
				record: seenPartOf(sighted, person, record),
				withheld,
				locked: lockedFor(sighted, person, record),
				labels: Object.fromEntries(
					references.flatMap(({ field }) => {
						const name = withheld.includes(field) ? undefined : nameOf(record, field);
						return name === undefined ? [] : [[field, name]];
					})
				),
				available: availableOn(resource, record as never, { holds: holds(person as never), now })
			};
		};

		const refersTo = Effect.fn(function* (person: Person, term: string, fields: readonly string[]) {
			const found = yield* Effect.forEach(
				references.filter(({ field, target }) => fields.includes(field) && isNamed(target, person)),
				({ field, target, table }) =>
					Effect.map(
						table.all({
							where: rowsFor(target.origin.sighted, person),
							...byTitle(target.title, term)
						}),
						(records) => [field, records.map(({ id }) => id)] as const
					)
			);
			return Object.fromEntries(found);
		});

		const select = Effect.fn(function* (
			person: Person,
			{ search, filters }: Filtered,
			sort?: Order,
			ago = 0
		) {
			const field = hiddenIn(resource, person, { search, filters, sort });
			if (field !== undefined) return yield* new FieldUnseen({ field });
			const now = (yield* Clock.currentTimeMillis) - ago;
			const given = Object.fromEntries(
				Object.entries(filters).flatMap(([field, value]) => {
					if (!isGiven(value)) return [];
					return [[field, resource.filterAs[field] ? rangeOf(value as When, now) : value]];
				})
			);
			const kept = origin.archives ? { archived: false } : {};
			const where: Where = {
				AND: [rowsFor(sighted, person), { ...kept, ...given } as Where]
			};
			const term = termIn(search);
			if (term === '') return { where };
			const searched = resource.search.filter((id) => !mayHide(resource, person)(id));
			const refers = yield* refersTo(person, term, searched);
			const fields = searched.filter((id) => !references.some(({ field }) => field === id));
			return { where, search: { term, fields, refers } };
		});

		const readPage = Effect.fn(function* ({
			after,
			take,
			sort,
			...filtered
		}: Sorted & { readonly after: string | null }) {
			const asker = yield* person;
			const { entries, ...cursors } = yield* own.page(
				yield* select(asker, filtered, sort),
				sort,
				after,
				take
			);
			const nameOf = yield* namesFor(asker, entries);
			const now = yield* Clock.currentTimeMillis;
			return { entries: entries.map((record) => rowFor(asker, record, nameOf, now)), ...cursors };
		});

		const count = Effect.fn(function* (filtered: Filtered) {
			return yield* own.count(yield* select(yield* person, filtered));
		});

		const tally = Effect.fn(function* ({
			by,
			...filtered
		}: Filtered & { readonly by: string | null }) {
			const asker = yield* person;
			if (by !== null && mayHide(resource, asker)(by)) return yield* new FieldUnseen({ field: by });
			const selection = yield* select(asker, filtered);
			const [period, ...others] = Object.values(filtered.filters).filter(isPeriod);
			const before =
				period && others.length === 0
					? yield* select(asker, filtered, undefined, lengthOf(period))
					: null;
			const { parts, ...counted } = yield* tallyOf<AnyRecord>(own, { selection, before, by });
			const ids = parts.map(({ value }) => String(value));
			const names = yield* namesIn(asker, by ?? '', ids);
			return {
				...counted,
				parts: parts.map((part) => ({ ...part, label: names.get(String(part.value)) ?? null }))
			};
		});

		const findLastPage = Effect.fn(function* ({ take, sort, ...filtered }: Sorted) {
			return yield* own.lastCursor(yield* select(yield* person, filtered, sort), sort, take);
		});

		const edit = resource.update?.command as Domain.Command.Any | undefined;
		const edits = edit?.events.map(({ tag }) => tag) ?? [];
		const titleOf = ({ _tag }: AnyEvent) =>
			edits.includes(_tag)
				? null
				: wordsOf(_tag.startsWith(aggregateName) ? _tag.slice(aggregateName.length) : _tag);

		const readRecord = Effect.fn(function* ({ id }: { readonly id: string }) {
			const asker = yield* person;
			const { entries } = yield* history.list(id, { order: 'desc' });
			const [latest] = entries;
			if (!latest || !isInSight(sighted, asker, recordOf(latest.event))) return null;
			const nameOf = yield* namesFor(
				asker,
				entries.map(({ event }) => recordOf(event))
			);
			const withheldNow = withheldFrom(sighted, asker, recordOf(latest.event));
			const valuesOf = (event: AnyEvent) => {
				const record = recordOf(event);
				const withheld = [...withheldNow, ...withheldFrom(sighted, asker, record)];
				const shown = compared.flatMap((field) =>
					withheld.includes(field) ? [] : [[field, record[field] ?? null] as const]
				);
				return spread(sighted.schema.fields, Object.fromEntries(shown)) as Readonly<
					Record<string, Cell>
				>;
			};
			return {
				...rowFor(asker, recordOf(latest.event), nameOf, yield* Clock.currentTimeMillis),
				removed: origin.removedBy.includes(latest.event._tag),
				history: historyOf(entries, {
					sees: (event) => isInSight(sighted, asker, recordOf(event)),
					valuesOf,
					nameIn: (event, field) => nameOf(recordOf(event), field),
					messageOf: origin.messageOf
				}).map(({ event, ...entry }) => ({ ...entry, title: titleOf(event) }))
			};
		});

		const readChoices = Effect.fn(function* ({
			field,
			search
		}: {
			readonly field: string;
			readonly search: string;
		}) {
			const asker = yield* person;
			const reference = offers.find((each) => each.field === field);
			if (!reference || mayHide(resource, asker)(field)) return yield* new FieldUnseen({ field });
			const { target, table } = reference;
			const named = isNamed(target, asker);
			const term = termIn(search);
			const { entries, next } = yield* Effect.orDie(
				table.page(
					{
						where: offeredTo(holds, asker, target),
						...byTitle(named ? target.title : 'id', term)
					},
					{ by: named ? target.title : 'id', descending: false },
					null,
					FIRST_CHOICES
				)
			);
			return {
				entries: entries.map((record) => ({
					id: record.id,
					label: (named && titleIn(target, record)) || record.id
				})),
				complete: term === '' && next === null
			};
		});

		return { own, readPage, count, tally, findLastPage, readRecord, readChoices };
	});

	const from = (key: keyof Effect.Success<typeof build>) =>
		Effect.map(build, (built) => built[key]);

	return Layer.mergeAll(
		implement(
			Log,
			Effect.succeed(() => new RecordHidden())
		),
		implement(
			Changes,
			Effect.map(
				log,
				(host) =>
					({ mode, key }: { readonly mode: Mode; readonly key: string }) =>
						Effect.gen(function* () {
							if (!WITHOUT_COMMAND_IDS.includes(mode)) return yield* new RecordHidden();
							const record = yield* latestIn(host, key);
							if (!record || !isInSight(sighted, yield* person, record))
								return yield* new RecordHidden();
						})
			)
		),
		implement(
			Rows,
			Effect.map(
				openTable(shape),
				(table) =>
					(
						batch: ReadonlyArray<{
							readonly event: AnyEvent;
							readonly envelope: Domain.Aggregate.Envelope;
						}>
					) =>
						(table as unknown as Rows).write(
							batch.map(({ event, envelope: { stream, seq } }) => {
								const record = recordOf(event);
								const row = origin.removedBy.includes(event._tag) ? null : record;
								return { id: record.id, row, stream, seq };
							})
						)
			),
			{ version }
		),
		implement(reads.list, from('readPage')),
		implement(reads.total, from('count')),
		implement(reads.tally, from('tally')),
		implement(reads.lastPage, from('findLastPage')),
		implement(reads.record, from('readRecord')),
		implement(
			reads.available,
			Effect.succeed(() =>
				Effect.map(person, (asker) => availableAlone(resource, holds(asker as never)))
			)
		),
		implement(reads.choices, from('readChoices'))
	) as unknown as Layer.Layer<Served<N>, never, RecordStore | ViewKey<`${N}Log`>>;
};

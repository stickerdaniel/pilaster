import type * as Domain from '@alchemy.run/domain';
import type { Host, ViewKey } from '@alchemy.run/domain/View';
import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import {
	acceptsNull,
	actionsOf,
	availableOn,
	encodedIn,
	fieldsOfWhere,
	fileFieldsOf,
	fileNameIn,
	filesIn,
	folded,
	hitOf,
	holdsReferences,
	holdsSeveral,
	inOrder,
	copiedFrom,
	staysClosed,
	useIn,
	inputOutlinesOf,
	isPresent,
	labelIn,
	labelOfList,
	LIST_PLACE,
	orderOf,
	lineOf,
	mayExport,
	mayHide,
	mayRead,
	mayShow,
	mayUse,
	narrowedOf,
	offersIn,
	offersUsedIn,
	narrowingIn,
	ownerOf,
	ownFilterIn,
	partsIn,
	pictureFieldsOf,
	readSeen,
	RECORD_OF_PART,
	referredIn,
	refuse,
	secretsIn,
	tellsWaiting,
	textsOf,
	whereOf,
	wholeFirst,
	ROWS_AT_ONCE,
	wordsOf,
	type After,
	type AnyResource,
	type Availability,
	type Contains,
	type Counted,
	type ExportAsked,
	type ExportPage,
	type ForEach,
	type HistoryEntry,
	type Present,
	type Viewer
} from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import { heldFilesIn } from './attaching.ts';
import { deletionIn } from './deleted.ts';
import { changesWith } from './history-changes.ts';
import { entriesOf, type Past } from './history.ts';
import {
	belowTitleOf,
	isNamedByRelation,
	listedByConditions,
	listedByOffers,
	offersOf,
	referencesOf,
	tagsIn,
	type AnyEvent,
	type Listed,
	type Reference
} from './origin.ts';
import { agoOf } from './moments.ts';
import { askedFor, askedWith } from './asked.ts';
import { oneOf } from './one-of.ts';
import { listAsked } from './list-asked.ts';
import { linkIdOf } from './link-ids.ts';
import type { Holds } from './named.ts';
import { openTable } from './guarded-table.ts';
import { earlierIn } from './past.ts';
import { pastReaderOf } from './past-reader.ts';
import { pastShapeOf } from './past-rows.ts';
import { cursorIn, positionOf, print, type Cell } from './paging.ts';
import { otherIn, referenceIn } from './path.ts';
import { orLeftOut } from './pulse-part.ts';
import { fittingFor, followedFrom } from './fitting.ts';
import { offeredTo, seesDeletion, shownTo } from './references.ts';
import { openRefusal } from './filled.ts';
import { CursorRefused, FieldUnseen } from './refusals.ts';
import {
	closedWhere,
	isInSight,
	lockedFor,
	nothing,
	rowsFor,
	seenPartOf,
	seesAll,
	withheldFrom,
	type AnyRecord,
	type AnySighted,
	type Where
} from './sight.ts';
import { stampsOf } from './stamps.ts';
import { sortedIn } from './rows-in-order.ts';
import {
	kindIn,
	openDeletions,
	termIn,
	type Order,
	RecordStore,
	StoreOfGuards,
	type Referred,
	type Related,
	type Selection,
	type Sought,
	type Standing,
	type Table,
	type Write
} from './store.ts';
import { trendOf } from './steps.ts';
import { eachAmong, lastOf, tallyOf } from './tally.ts';
import { secretKeysOf } from './secret-service.ts';
import { usedWordsOf } from './used-words.ts';

declare const asks: unique symbol;
export type Person = { readonly id: string; readonly name: string; readonly [asks]: true };
type Rows = Table<AnyRecord>;
export type Log<N extends string> = Effect.Effect<
	Host<AnyRecord, typeof Schema.String, AnyEvent>,
	never,
	ViewKey<`${N}Log`>
>;

interface NamedIds {
	readonly ids: readonly string[];
	readonly unread?: Set<string>;
}

export interface Filtered {
	readonly search: string;
	readonly filters: { readonly [field in string]?: readonly unknown[] };
	readonly lens?: string;
}

export interface Leaving {
	readonly except?: readonly string[];
}

interface States {
	readonly get: (id: string) => Effect.Effect<unknown>;
}

interface NamedBy extends Pick<Reference, 'target' | 'isList'> {
	readonly table: Rows;
}

interface Named {
	readonly name: string;
	readonly isArchived: boolean;
}

interface Sorted extends Filtered {
	readonly sort: Order;
	readonly take: number;
}

export class RightMissing extends Schema.TaggedError<RightMissing>()('RightMissing', {
	resource: Schema.String
}) {
	override get message() {
		return `A person without the right to read ${this.resource} asked for its rows. Let holds and the middleware of the right give the same answer.`;
	}
}

const FIRST_CHOICES = 50;
const LOOKUPS_AT_ONCE = 10;
const DELETED = 'Deleted';
const BY_ID: Order = { by: 'id', descending: false };

const textOf = (record: AnyRecord, field: string) => String(record[field] ?? '');

export const sightedOf = ({ origin: { sighted }, resource }: Listed): AnySighted => ({
	schema: sighted.schema,
	sees: sighted.sees,
	get access() {
		return resource().access;
	}
});

export const titleIn = ({ origin, title }: Listed, record: AnyRecord) => {
	const languages = textsOf(origin.sighted.schema.fields[title]);
	return languages.length > 0 ? labelIn(languages, record[title]) : textOf(record, title);
};

const heldIn = (record: AnyRecord, reference: Reference) => [
	...new Set(referredIn(reference, record[reference.input]).map(({ id }) => id))
];

const byTitle = (
	title: string,
	term: string,
	as: Sought['as'] = 'words'
): Pick<Selection<AnyRecord>, 'search'> =>
	term === '' ? {} : { search: { term, fields: [title], refers: {}, as } };

export const openRows = ({ shape }: Listed) =>
	openTable(shape) as unknown as Effect.Effect<Rows, never, RecordStore>;

const opened = new WeakMap<object, Map<Listed, Rows>>();

const giving =
	(store: RecordStore['Service']) =>
	<A, E, R>(asked: Effect.Effect<A, E, R>) =>
		Effect.provideService(asked, RecordStore, store);

export const openPlacesForGuards = Effect.map(RecordStore, giving);

export const withHandedPlaces =
	(mistake: string) =>
	<A, E, R>(asked: Effect.Effect<A, E, R>) =>
		Effect.gen(function* () {
			const handed = yield* Effect.serviceOption(StoreOfGuards);
			const own = yield* Effect.serviceOption(RecordStore);
			const store = Option.getOrElse(
				Option.orElse(handed, () => own),
				() => refuse(mistake)
			);
			return yield* giving(store)(asked);
		});

export const openPlaces = Effect.fnUntraced(function* (listed: Listed) {
	const store = yield* RecordStore;
	const tables = opened.get(store) ?? new Map<Listed, Rows>();
	opened.set(store, tables);
	const known = tables.get(listed);
	if (known) return known;
	const table = yield* openRows(listed);
	tables.set(listed, table);
	return table;
});

export const openPast = (listed: Listed) => {
	const shape = pastShapeOf(listed);
	return (
		shape
			? openTable(shape)
			: Effect.die(new Error(`${listed.resourceName} shows no links, so it has no past of them`))
	) as Effect.Effect<Rows, never, RecordStore>;
};

export type Reader = Effect.Success<ReturnType<typeof readerOf<string>>>;

export interface Heard {
	readonly event: AnyEvent;
	readonly envelope: Domain.Aggregate.Envelope;
}

export type RowWrite = Required<Write<AnyRecord>>;

export type Held = ReadonlyMap<string, Standing<AnyRecord>>;

export const NOTHING_HELD: Held = new Map();

export const isNext = (
	{ seq, stream }: Heard['envelope'],
	before: Standing<AnyRecord> | undefined
) => seq === 1 || (before !== undefined && !before.lacksPast && before.seqIn(stream) >= seq - 1);

export const standingAfter = ({ row, seq, lacksPast }: RowWrite): Standing<AnyRecord> => ({
	row,
	lacksPast,
	seqIn: () => seq
});

export const rowsOf = ({ origin }: Listed): RowsFrom => {
	const { attaching, begins, deletion, link, readings, recordOf, removedBy } = origin;
	const { isFirst, stamped } = stampsOf(origin);
	const silent: readonly string[] = [
		...(deletion ? [deletion.ErasureDue, deletion.Emptied, deletion.Erased] : []),
		...(link ? [link.Emptied] : []),
		...(attaching ? [attaching.FileRequested, attaching.FilesReleased] : []),
		...(readings ? [readings.SecretShown] : [])
	].map(({ tag }) => tag);
	const isSilent = ({ event }: Heard) => silent.includes(event._tag);
	const needs = (heard: readonly Heard[]) => {
		if (begins === undefined) return [];
		const oldest = new Map(heard.toReversed().map((entry) => [recordOf(entry.event).id, entry]));
		return [...oldest].flatMap(([id, entry]) => (isFirst(entry) && !isSilent(entry) ? [] : [id]));
	};
	const rowsFrom = (heard: readonly Heard[], held: Held): readonly RowWrite[] => {
		const latest = new Map(held);
		return heard.flatMap((entry) => {
			const { event, envelope } = entry;
			const { id } = recordOf(event);
			const before = latest.get(id);
			const isTold = !isSilent(entry);
			if (!isTold && !before?.row) return [];
			const row = isTold ? stamped(before?.row ?? undefined, entry) : (before?.row ?? null);
			const startsAnew = begins === undefined || (isTold && isFirst(entry));
			const lacksPast = !startsAnew && !isNext(envelope, before);
			const isGone = removedBy.includes(event._tag);
			const write = {
				id,
				row: isGone ? null : row,
				stream: envelope.stream,
				seq: envelope.seq,
				lacksPast: lacksPast && !isGone
			};
			latest.set(id, standingAfter(write));
			return [write];
		});
	};
	return { needs, rowsFrom };
};

export interface RowsFrom {
	readonly needs: (heard: readonly Heard[]) => readonly string[];
	readonly rowsFrom: (heard: readonly Heard[], held: Held) => readonly RowWrite[];
}

export const writingWith = (
	open: Effect.Effect<Rows, never, RecordStore>,
	{ needs, rowsFrom }: RowsFrom
) =>
	Effect.map(open, (table) =>
		Effect.fn(function* (heard: readonly Heard[]) {
			const ids = needs(heard);
			const held = ids.length === 0 ? NOTHING_HELD : yield* table.standing(ids);
			yield* table.write(rowsFrom(heard, held));
		})
	);

export const writerOf = (listed: Listed) => writingWith(openRows(listed), rowsOf(listed));

export const readerOf = <N extends string>(
	{ holds }: Pick<Setup<never, never>, 'holds'>,
	listed: Listed,
	log: Log<N>
) => {
	const { origin, resourceName, suggests } = listed;
	const { recordOf } = origin;
	const secrets = new Set(secretsIn(origin.sighted.schema.fields));
	const { isFirst, isReading, needsPast, newestIn } = stampsOf(origin);
	const { aggregateName } = origin.aggregate;
	const resource = listed.resource();
	const sighted = sightedOf(listed);
	const tagged = tagsIn(sighted.schema);
	const used = offersUsedIn(sighted.schema.fields);
	const files = new Set(fileFieldsOf(sighted.schema.fields).map(([field]) => field));
	const pictureFields = new Set(pictureFieldsOf(sighted.schema.fields));
	const isOpen = ({ resource }: Listed, person: Person) =>
		holds(person as never)(resource().right.record);
	const isNamed = (target: Listed, person: Person) =>
		isOpen(target, person) && !mayHide(target.resource(), person)(target.title);
	const noteFor = (target: Listed, person: Person) => {
		const { note } = target.resource();
		if (!note || !isOpen(target, person)) return () => ({});
		const lists = Object.entries(target.origin.sighted.schema.fields).flatMap(([field, held]) =>
			holdsReferences(held) ? [field] : []
		);
		return (record: AnyRecord) => {
			const withheld = [...lists, ...withheldFrom(sightedOf(target), person, record)];
			const text = readSeen(record, (field) => withheld.includes(field), note);
			return text ? { note: text } : {};
		};
	};
	const bringsFor = (reference: string, person: Person) => {
		const { schema } = sighted;
		const mayHideFrom = mayHide(resource, person);
		const isKept = (field: string) => mayHideFrom(field) || staysClosed(resource, person, field);
		const copies = Object.entries({ ...useIn(schema).derives, ...suggests }).flatMap(
			([copy, path]) =>
				typeof path === 'string' && referenceIn(path) === reference && !isKept(copy)
					? [[copy, otherIn(path)] as const]
					: []
		);
		if (copies.length === 0) return () => ({});
		return (record: AnyRecord) => ({
			brings: Object.fromEntries(
				copies.flatMap(([copy, other]) => {
					const value = (record as Readonly<Record<string, unknown>>)[other];
					const takes = Schema.is(Schema.toType(schema.fields[copy] ?? Schema.Never));
					return takes(value) ? [[copy, encodedIn(resource, copy, value)]] : [];
				})
			)
		});
	};
	const withRight =
		<Input, A, E, R>(
			read: keyof AnyResource['reads'],
			answer: (asker: Person, input: Input) => Effect.Effect<A, E, R>
		) =>
		(asker: Person, input: Input): Effect.Effect<A, E | RightMissing, R> =>
			mayRead(resource, read, holds(asker as never))
				? answer(asker, input)
				: Effect.fail(new RightMissing({ resource: resourceName }));

	return Effect.gen(function* () {
		const copies = Object.keys(useIn(sighted.schema).derives);
		const taken = resource.update
			? inputOutlinesOf(resource.update, sighted.schema).flatMap(({ id }) =>
					id in sighted.schema.fields ? [id] : []
				)
			: [];
		const compared = [...taken, ...copies];
		const editable = (origin.aggregate as { readonly editable?: readonly string[] }).editable ?? [];
		const host = yield* Effect.serviceOption(
			origin.aggregate as unknown as Context.Key<never, States>
		);
		const stateOf = (id: string) =>
			Option.match(host, {
				onNone: () => Effect.die(new Error(`Nobody can read ${aggregateName} here`)),
				onSome: ({ get }) => get(id)
			});
		const own = yield* openRows(listed);
		const refuseWhileFilling = yield* openRefusal;
		const secretKeys = yield* secretKeysOf(sighted.schema);
		const history = yield* log;
		const deletions = yield* openDeletions;
		const offers = yield* Effect.forEach(
			offersOf(listed),
			Effect.fnUntraced(function* ({ field, target }) {
				const below = belowTitleOf(target);
				return {
					field,
					target,
					table: yield* openRows(target),
					below: below && { ...below, table: yield* openRows(below.target) }
				};
			})
		);
		yield* Effect.forEach([...listedByConditions(listed), ...listedByOffers(listed)], openRows, {
			discard: true
		});
		const references = referencesOf(listed).flatMap((reference) =>
			offers.flatMap(({ field, table }) =>
				field === reference.field ? [{ ...reference, table }] : []
			)
		);

		const ends = references.filter(({ field }) => origin.link?.between.includes(field));
		const within = (person: Person) =>
			ends.length > 0 && {
				within: Object.fromEntries(
					ends.map(({ field, target }): readonly [string, Related] => [
						field,
						{ table: target.shape.name, where: shownTo(holds, person, target) as Related['where'] }
					])
				)
			};

		const shownAmong = Effect.fn(function* (person: Person, records: readonly AnyRecord[]) {
			const seen = records.filter((record) => isInSight(sighted, person, record));
			if (seen.length === 0) return seen;
			const among = yield* Effect.forEach(ends, ({ field, target, table }) =>
				Effect.map(
					table.all({
						where: {
							AND: [
								shownTo(holds, person, target),
								{ id: { in: [...new Set(seen.map((record) => textOf(record, field)))] } }
							]
						}
					}),
					(found) => ({ field, ids: new Set(found.map(({ id }) => id)) })
				)
			);
			return seen.filter((record) =>
				among.every(({ field, ids }) => ids.has(textOf(record, field)))
			);
		});

		const shows = (person: Person, record: AnyRecord) =>
			Effect.map(shownAmong(person, [record]), (shown) => shown.length > 0);

		const deletedAmong = Effect.fn(function* (
			person: Person,
			target: Listed,
			ids?: readonly string[]
		) {
			const { aggregate, deletion } = target.origin;
			if (!deletion || ids?.length === 0 || !isOpen(target, person)) return [];
			const found = yield* deletions.among(aggregate.aggregateName, ids);
			return found.flatMap(({ id, by }) => (seesDeletion(holds, person, target, by) ? [id] : []));
		});

		const namesOf = Effect.fn(function* (
			person: Person,
			{ target, table, isList }: NamedBy,
			ids: readonly string[]
		) {
			const named = isNamed(target, person);
			if (ids.length === 0 || !(isList ? isOpen(target, person) : named))
				return new Map<string, Named>();
			const found = yield* table.all({
				where: {
					id: { in: [...new Set(ids)] },
					AND: [rowsFor(target.origin.sighted, person)]
				} as Where
			});
			const tellsArchived =
				target.origin.archives && !mayHide(target.resource(), person)('archived');
			return new Map(
				found.map((record): readonly [string, Named] => [
					record.id,
					{
						name: named ? titleIn(target, record) || (isList ? record.id : '') : record.id,
						isArchived: tellsArchived && record['archived'] === true
					}
				])
			);
		});

		const namesBy = Effect.fn(function* (
			person: Person,
			reference: NamedBy,
			ids: readonly string[]
		) {
			const names = yield* namesOf(person, reference, ids);
			const unnamed = [...new Set(ids)].filter((id) => !names.has(id));
			const deleted = yield* deletedAmong(person, reference.target, unnamed);
			return {
				names: new Map([
					...names,
					...deleted.map((id) => [id, { name: DELETED, isArchived: false }] as const)
				]),
				deleted
			};
		});

		const namesIn = (person: Person, field: string, ids: readonly string[]) => {
			const reference = references.find((each) => each.field === field);
			return reference
				? namesBy(person, reference, ids)
				: Effect.succeed({ names: new Map<string, Named>(), deleted: [] });
		};

		const detailsFor = Effect.fn(function* (
			person: Person,
			{ target, below }: (typeof offers)[number],
			records: readonly AnyRecord[]
		) {
			const resource = target.resource();
			const { subtitle } = resource;
			if (subtitle === undefined || (below && isNamedByRelation(below.target))) return () => ({});
			const valueIn = (record: AnyRecord) =>
				seenPartOf(sightedOf(target), person, record)[subtitle] ?? '';
			const ids = records.map((record) => String(valueIn(record))).filter((id) => id !== '');
			const found = below && (yield* namesBy(person, below, ids));
			return (record: AnyRecord) => {
				const value = valueIn(record);
				const detail = found ? (found.names.get(String(value))?.name ?? '') : value;
				if (detail === '') return {};
				return { detail: found ? detail : encodedIn(resource, subtitle, detail) };
			};
		});

		const namesFor = Effect.fn(function* (
			person: Person,
			records: readonly AnyRecord[],
			among: typeof references = references
		) {
			const names = new Map(
				yield* Effect.forEach(among, (reference) =>
					Effect.map(
						namesIn(
							person,
							reference.field,
							records.flatMap((record) => heldIn(record, reference))
						),
						(found) => [reference.field, found] as const
					)
				)
			);
			const entriesOf = (record: AnyRecord, reference: Reference) =>
				heldIn(record, reference).flatMap((id) => {
					const found = names.get(reference.field)?.names.get(id);
					return found === undefined ? [] : [[id, found.name] as const];
				});
			const lists = references.filter(({ isList }) => isList);
			const idsWhere = (
				record: AnyRecord,
				withheld: readonly string[],
				isMeant: (found: Effect.Success<ReturnType<typeof namesIn>>, id: string) => boolean
			) =>
				Object.fromEntries(
					references.flatMap((reference) => {
						const { field, input } = reference;
						const found = names.get(field);
						const ids =
							found && !withheld.includes(input)
								? heldIn(record, reference).filter((id) => isMeant(found, id))
								: [];
						return ids.length > 0 ? [[field, ids] as const] : [];
					})
				);
			return {
				entriesOf,
				nameOf: (field: string, id: unknown) => names.get(field)?.names.get(String(id))?.name,
				archivedIn: (record: AnyRecord, withheld: readonly string[]) =>
					idsWhere(record, withheld, ({ names }, id) => names.get(id)?.isArchived === true),
				deletedAt: (record: AnyRecord, withheld: readonly string[]) =>
					idsWhere(record, withheld, ({ deleted }, id) => deleted.includes(id)),
				seen: (record: AnyRecord): AnyRecord => ({
					...record,
					...Object.fromEntries(
						lists.flatMap((reference) => {
							const { field } = reference;
							if (!(field in record)) return [];
							const ids = entriesOf(record, reference).map(([id]) => id);
							const isUnset =
								ids.length === 0 && acceptsNull(sighted.schema.fields[field] ?? Schema.Never);
							return [[field, isUnset ? null : ids]];
						})
					)
				})
			};
		});

		type Names = Effect.Success<ReturnType<typeof namesFor>>;

		const labelsFor = (record: AnyRecord, withheld: readonly string[], names: Names) => {
			const labels = new Map<string, string>();
			const within = new Map<string, Array<readonly [string, string]>>();
			for (const reference of references) {
				const { input, inner, isList } = reference;
				const entries = withheld.includes(input) ? [] : names.entriesOf(record, reference);
				const [first] = entries;
				if (!first) continue;
				const label = isList || inner !== undefined ? labelOfList(entries) : first[1];
				if (inner === undefined) labels.set(input, label);
				else within.set(input, [...(within.get(input) ?? []), [inner, label]]);
			}
			for (const [input, each] of within) labels.set(input, labelOfList(each));
			const deleted = names.deletedAt(record, withheld);
			return {
				labels: Object.fromEntries(labels),
				...(Object.keys(deleted).length > 0 && { deleted })
			};
		};

		const rowFor = (person: Person, record: AnyRecord, names: Names, now: number) => {
			const withheld = withheldFrom(sighted, person, record);
			return {
				record: names.seen(seenPartOf(sighted, person, record)),
				withheld,
				locked: lockedFor(sighted, person, record),
				...labelsFor(record, withheld, names),
				available: availableOn(resource, record as never, {
					holds: holds(person as never),
					now,
					withheld
				})
			};
		};

		const refersTo = (person: Person, fields: readonly string[]) =>
			Object.fromEntries(
				references
					.filter(({ field, target }) => fields.includes(field) && isNamed(target, person))
					.map(({ field, target }): readonly [string, Referred] => [
						field,
						{
							table: target.shape.name,
							where: rowsFor(target.origin.sighted, person) as Referred['where'],
							fields: [target.title]
						}
					])
			);

		const ownFields = (fields: readonly string[]) =>
			fields.filter((id) => !references.some(({ field }) => field === id));

		const inSightAmong = Effect.fn(function* (
			person: Person,
			field: string,
			values: readonly unknown[]
		) {
			const reference = references.find((each) => each.field === field);
			if (!reference) return values;
			const { target, table } = reference;
			if (!isOpen(target, person)) return values.filter((value) => typeof value !== 'string');
			if (!target.origin.sighted.sees) return values;
			const seen = yield* table.all({
				where: {
					AND: [
						rowsFor(target.origin.sighted, person),
						{ id: { in: values.filter((value) => typeof value === 'string') } }
					]
				}
			});
			return values.filter(
				(value) => typeof value !== 'string' || seen.some(({ id }) => id === value)
			);
		});

		const knownIn = Effect.fn(function* (
			person: Person,
			{ target, table }: (typeof references)[number]
		) {
			const { sighted: aimed, removedBy } = target.origin;
			if (!aimed.sees && removedBy.length === 0) return undefined;
			const rows = yield* table.all({ where: rowsFor(aimed, person) });
			return [...rows.map(({ id }) => id), ...(yield* deletedAmong(person, target))];
		});

		const holding = Effect.fn(function* (
			person: Person,
			field: string,
			values: readonly unknown[]
		) {
			const reference = references.find((each) => each.field === field && each.isList);
			const seen = yield* inSightAmong(person, field, values);
			if (!reference && !holdsSeveral(sighted.schema.fields[field] ?? Schema.Never))
				return oneOf({ [field]: seen }).where as Where;
			const given = seen.flatMap((value) =>
				value === null || isPresent(value) ? [] : [{ [field]: { has: value } }]
			);
			const asksNone = values.includes(null);
			if (!asksNone && !values.some(isPresent)) return { OR: given } as Where;
			if (reference && !isOpen(reference.target, person)) return asksNone ? {} : nothing;
			const known = reference && (yield* knownIn(person, reference));
			if (!asksNone)
				return { [field]: known ? { some: { in: known } } : { isEmpty: false } } as Where;
			const none = known ? { none: { in: known } } : { isEmpty: true };
			return { OR: [...given, { [field]: null }, { [field]: none }] } as Where;
		});

		const select = Effect.fn(function* (
			person: Person,
			{ search, filters, lens }: Filtered,
			{
				sort,
				at,
				ago = 0,
				waits
			}: {
				readonly sort?: Order;
				readonly at?: number;
				readonly ago?: number;
				readonly waits?: object | undefined;
			} = {}
		) {
			const asked = Object.entries(filters).flatMap(([field, values]) => {
				const filled = values?.filter(isPresent) ?? [];
				if (!values || (filled.length > 0 && values.includes(null))) return [];
				return [[field, filled.length > 0 ? filled : values] as const];
			});
			const now = at ?? (yield* Clock.currentTimeMillis);
			const viewer = { person, holds: holds(person as never), now };
			const shown = yield* listAsked(
				resource,
				{ search, filters, lens, ...(sort && { sort }) },
				viewer
			);
			const task = shown.lens ? whereOf(shown.lens, viewer) : waits;
			const timed: Where[] = [];
			const held: Array<(typeof asked)[number]> = [];
			const contains: Record<string, ReadonlyArray<Contains | null | Present>> = {};
			for (const [field, values] of asked) {
				if (ownFilterIn(resource, field)) continue;
				const narrowing = narrowingIn(resource, field);
				if (narrowing === 'text') contains[field] = values as (typeof contains)[string];
				else if (narrowing !== 'time') held.push([field, values]);
				else timed.push(oneOf({ [field]: values }, now - ago).where as Where);
			}
			const given = yield* Effect.forEach(held, ([field, values]) =>
				holding(person, field, values)
			);
			const namesArchived =
				filters['archived'] || (task && fieldsOfWhere(task).includes('archived'));
			const conditions = askedFor(shown, viewer, asked, origin.archives && !namesArchived);
			const kept = conditions.keepsArchived ? [{ archived: false }] : [];
			const where: Where = {
				AND: [
					rowsFor(sighted, person),
					...(waits && !shown.lens ? [closedWhere(waits)] : []),
					...(kept as readonly Where[]),
					...timed,
					...given
				]
			};
			const term = termIn(search);
			const kin = { where, contains, asked: conditions.asked, ...within(person) };
			if (term === '') return kin;
			const searched = resource.search.filter((id) => !mayHide(resource, person)(id));
			const refers = refersTo(person, searched);
			return { ...kin, search: { term, fields: ownFields(searched), refers } };
		});

		const rowsOf = Effect.fn(function* (asker: Person, records: readonly AnyRecord[]) {
			const names = yield* namesFor(asker, records);
			const now = yield* Clock.currentTimeMillis;
			return records.map((record) => rowFor(asker, record, names, now));
		});

		const numbered = Effect.fnUntraced(function* (
			selection: Selection<AnyRecord>,
			sort: Sorted['sort'],
			after: After,
			take: number
		) {
			const cursor = cursorIn(after);
			if (cursor !== undefined && !/^\d{1,15}$/.test(cursor)) return yield* new CursorRefused();
			const asked = Number(cursor ?? after);
			const isUp = cursor !== undefined && cursor !== after;
			const start = isUp ? Math.max(0, asked - take) : asked;
			const { entries, next } = yield* own.page(
				selection,
				sort,
				start,
				isUp ? asked - start : take
			);
			return {
				entries,
				previous: start > take ? String(start - take) : null,
				before: start > 0 ? String(start) : null,
				next: next && String(start + entries.length)
			};
		});

		const page = Effect.fn(function* (
			asker: Person,
			{ after, take, sort, ...filtered }: Sorted & { readonly after: After }
		) {
			const selection = yield* select(asker, filtered, { sort });
			const { entries, ...cursors } = yield* sort.by === LIST_PLACE
				? numbered(selection, sort, after, take)
				: own.page(selection, sort, after, take);
			return { entries: yield* rowsOf(asker, entries), ...cursors };
		});

		const lastPage = Effect.fn(function* (asker: Person, { take, sort, ...filtered }: Sorted) {
			const selection = yield* select(asker, filtered, { sort });
			if (sort.by !== LIST_PLACE) return yield* own.lastCursor(selection, sort, take);
			const total = yield* own.count(selection);
			return total > take ? String(Math.floor((total - 1) / take) * take) : null;
		});

		const byIdAfter = (selection: Selection<AnyRecord>, id: string | null, take: number) => {
			const from = id === null ? null : print(positionOf(id, id));
			return Effect.catchTag(own.page(selection, BY_ID, from, take), 'CursorRefused', Effect.die);
		};

		const after = Effect.fn(function* (
			asker: Person,
			{
				id,
				take,
				at,
				...filtered
			}: Filtered & { readonly id: string | null; readonly take: number; readonly at?: number }
		) {
			const { entries } = yield* byIdAfter(
				yield* select(asker, filtered, { sort: BY_ID, ...(at !== undefined && { at }) }),
				id,
				take
			);
			return yield* rowsOf(asker, entries);
		});

		const seen = Effect.fn(function* (
			asker: Person,
			{ id, take, at, ...filtered }: Parameters<typeof after>[1]
		) {
			const { entries } = yield* byIdAfter(
				yield* select(asker, filtered, { sort: BY_ID, ...(at !== undefined && { at }) }),
				id,
				take
			);
			const lists = references.filter(({ isList }) => isList);
			const names = yield* namesFor(asker, entries, lists);
			return entries.map((record) => names.seen(seenPartOf(sighted, asker, record)));
		});

		const ranksOf = new Map<string, ReadonlyMap<string, number>>();
		const ranked = Effect.fnUntraced(function* (asker: Person, ids: readonly string[]) {
			const known = ranksOf.get(asker.id);
			if (known && ids.every((id) => known.has(id))) return known;
			const rows = yield* own.all({ where: rowsFor(sighted, asker) });
			const places = rows.map((row) => ({
				value: (row[LIST_PLACE] ?? null) as Cell,
				id: row.id
			}));
			const ranks = new Map(places.sort(orderOf(false)).map(({ id }, rank) => [id, rank]));
			ranksOf.set(asker.id, ranks);
			return ranks;
		});

		const exported = Effect.fn(function* (
			asker: Person,
			{ after: id, fields, sort, ...filtered }: ExportAsked
		) {
			const closed = fields.find((field) => secrets.has(field) || !mayShow(resource, asker)(field));
			if (closed !== undefined) return yield* new FieldUnseen({ field: closed });
			const among = references.filter(({ input }) => fields.includes(input));
			yield* refuseWhileFilling(
				[listed, ...[...among, ...ends].map(({ target }) => target), ...listedByConditions(listed)],
				id === null
			);
			const { entries, next } = yield* byIdAfter(
				yield* select(asker, filtered, { sort }),
				id,
				ROWS_AT_ONCE
			);
			const names = yield* namesFor(asker, entries, among);
			const isPlaced = sort.by === LIST_PLACE;
			if (id === null) ranksOf.delete(asker.id);
			const ranks = isPlaced
				? yield* ranked(
						asker,
						entries.map((record) => record.id)
					)
				: undefined;
			if (next === null) ranksOf.delete(asker.id);
			const rows = entries.map((record): ExportPage['rows'][number] => {
				const withheld = withheldFrom(sighted, asker, record);
				const seen = seenPartOf(sighted, asker, record);
				return {
					record: Struct.pick(names.seen(seen), ['id', ...fields]),
					labels: labelsFor(record, withheld, names).labels,
					place: ranks
						? (ranks.get(record.id) ?? null)
						: positionOf(sortedIn(sighted.schema.fields, seen, sort.by), record.id).value
				};
			});
			return { rows, next: next === null ? null : (entries.at(-1)?.id ?? null) };
		});

		const latestOf = Effect.fn(function* (id: string) {
			const { entries } = yield* history.list(id, { order: 'desc', take: 1 });
			const [latest] = entries;
			if (!latest || origin.removedBy.includes(latest.event._tag)) return undefined;
			if (!needsPast(latest.event)) return newestIn(entries);
			return newestIn((yield* history.list(id, { order: 'desc' })).entries);
		});

		const sinceItsStart = Effect.fn(function* (record: AnyRecord) {
			if (origin.begins === undefined || 'createdAt' in record) return record;
			const { entries } = yield* history.list(
				record.id,
				origin.link ? { order: 'desc' } : { order: 'asc', take: 1 }
			);
			return { ...record, ...Struct.pick(newestIn(entries) ?? record, ['createdAt']) };
		});

		const unlessUnread = <A, E, R, B>(
			read: Effect.Effect<A, E, R>,
			otherwise: (failure: Schema.SchemaError) => Effect.Effect<B>
		) =>
			Effect.catchDefect(read, (defect) =>
				Schema.isSchemaError(defect) ? otherwise(defect) : Effect.die(defect)
			);

		const inSight = Effect.fn(function* (
			asker: Person,
			ids: readonly string[],
			unread?: Set<string>
		) {
			const asked = [...new Set(ids)];
			const where: Where = { id: { in: asked } };
			const all = own.all({ where });
			const rows = yield* unread ? unlessUnread(all, () => Effect.succeed([])) : all;
			const held = new Map(rows.map((record) => [record.id, record]));
			const seesEach = ends.length === 0 && seesAll(sighted, asker);
			const latest = (id: string) =>
				unread
					? unlessUnread(latestOf(id), (failure) => {
							if (seesEach) unread.add(id);
							return Effect.as(
								Effect.logError(
									`The record ${id} of ${resourceName} cannot be read with this schema`,
									failure
								),
								undefined
							);
						})
					: latestOf(id);
			const found = yield* Effect.forEach(
				asked,
				(id) => {
					const record = held.get(id);
					return record ? Effect.succeed(record) : latest(id);
				},
				{ concurrency: LOOKUPS_AT_ONCE }
			);
			return yield* shownAmong(
				asker,
				found.filter((record) => record !== undefined)
			);
		});

		const rowsInSight = Effect.fn(function* (asker: Person, ids: readonly string[]) {
			const found = yield* own.all({
				where: { AND: [rowsFor(sighted, asker), { id: { in: ids } }] }
			});
			return found.map(({ id }) => id);
		});

		const file = Effect.fn(function* (
			asker: Person,
			{ id, key }: { readonly id: string; readonly key: string }
		) {
			const record = yield* latestOf(id);
			if (!record || !(yield* shows(asker, record))) return undefined;
			const seen = filesIn(sighted.schema.fields, seenPartOf(sighted, asker, record));
			return seen.find(({ file }) => file.key === key)?.file;
		});

		const pictures = Effect.fn(function* (
			asker: Person,
			asked: ReadonlyArray<{ readonly id: string; readonly key: string }>
		) {
			const seenIn = (record: AnyRecord) =>
				filesIn(sighted.schema.fields, seenPartOf(sighted, asker, record)).flatMap(
					({ field, file }) => (pictureFields.has(field) ? [file] : [])
				);
			const keys = new Set(asked.map(({ key }) => key));
			const wanted = (records: readonly AnyRecord[]) =>
				records.flatMap((record) => seenIn(record).filter(({ key }) => keys.has(key)));
			const listed = wanted(
				yield* inSight(
					asker,
					asked.map(({ id }) => id)
				)
			);
			const found = new Set(listed.map(({ key }) => key));
			const later = new Set(asked.flatMap(({ id, key }) => (found.has(key) ? [] : [id])));
			const latest = yield* Effect.forEach(later, latestOf, { concurrency: LOOKUPS_AT_ONCE });
			const inTime = yield* shownAmong(
				asker,
				latest.filter((record) => record !== undefined)
			);
			return [...listed, ...wanted(inTime).filter(({ key }) => !found.has(key))];
		});

		const known = Effect.fn(function* (asker: Person, { ids, unread }: NamedIds) {
			const records = yield* Effect.forEach(yield* inSight(asker, ids, unread), sinceItsStart, {
				concurrency: LOOKUPS_AT_ONCE
			});
			return yield* rowsOf(asker, records);
		});

		const titles = Effect.fn(function* (asker: Person, { ids, unread }: NamedIds) {
			const records = yield* inSight(asker, ids, unread);
			return records.map((record) => {
				const isWithheld = withheldFrom(sighted, asker, record).includes(listed.title);
				return { id: record.id, title: isWithheld ? null : titleIn(listed, record) };
			});
		});

		const beginningWith = (person: Person, term: string): Sought => {
			const fields = [listed.title];
			const refers = refersTo(person, fields);
			return { term, fields: ownFields(fields), refers, as: 'start' };
		};

		const hitsIn = Effect.fn(function* (person: Person, records: readonly AnyRecord[]) {
			const { badge, line, searched } = lineOf(resource);
			const shown = [listed.title, badge, ...line, ...searched];
			const among = references.filter(({ field }) => shown.includes(field));
			const names = yield* namesFor(person, records, among);
			return records.map((record) => {
				const seen = names.seen(seenPartOf(sighted, person, record));
				const { labels } = labelsFor(record, withheldFrom(sighted, person, record), names);
				const isReference = references.some(({ field }) => field === listed.title);
				const named = isReference ? labels[listed.title] : titleIn(listed, record);
				const title = listed.title in seen ? named || null : null;
				return hitOf(resource, title, { record: seen, labels });
			});
		});

		const find = Effect.fn(function* (
			asker: Person,
			{ search, take }: { readonly search: string; readonly take: number }
		) {
			const selection = yield* select(asker, { search, filters: {} });
			const isVeiled = mayHide(resource, asker)(listed.title);
			const ordersByTitle = !isVeiled && kindIn(sighted.schema.fields, listed.title) !== undefined;
			const { entries, count } = yield* own.find(
				selection,
				ordersByTitle ? listed.title : 'id',
				take,
				isVeiled ? undefined : beginningWith(asker, termIn(search))
			);
			return { count, hits: yield* hitsIn(asker, entries) };
		});

		const count = Effect.fn(function* (
			asker: Person,
			{ except = [], ...filtered }: Filtered & Leaving
		) {
			const { where, ...rest } = yield* select(asker, filtered);
			return yield* own.count({ ...rest, where: { AND: [where, { id: { notIn: except } }] } });
		});

		const waiting = Effect.fn(function* (asker: Person, now: number) {
			const viewer = { person: asker, holds: holds(asker as never), now };
			const asked = [
				{ waits: resource.waits, isFor: () => tellsWaiting(resource, viewer) },
				...narrowedOf(resource)
					.filter((lens) => lens.waits)
					.map((lens) => ({ lens: lens.lensId, isFor: () => mayUse(resource, lens, viewer) }))
			];
			const found = yield* Effect.forEach(
				asked,
				({ isFor, waits, ...lens }: { isFor: () => boolean; lens?: string; waits?: object }) =>
					orLeftOut(
						Effect.suspend(() =>
							isFor()
								? select(asker, { search: '', filters: {}, ...lens }, { at: now, waits })
								: Effect.undefined
						).pipe(
							Effect.map(
								(selection) => selection && { ...lens, table: listed.shape.name, selection }
							)
						)
					)
			);
			return found.filter((each) => each !== undefined);
		});

		const tallyForEach = Effect.fn(function* (
			asker: Person,
			filtered: Filtered,
			each: ForEach,
			sum: string | undefined
		) {
			const { through, ids, isWhole } = each;
			if (isWhole) yield* refuseWhileFilling([listed, ...listedByConditions(listed)], true);
			const now = yield* Clock.currentTimeMillis;
			const asked = filtered.filters[through];
			const among = asked ? ids.filter((id) => asked.includes(id)) : ids;
			const filters = { ...filtered.filters, [through]: among };
			const selection = yield* select(asker, { ...filtered, filters }, { at: now });
			return yield* eachAmong<AnyRecord>(own, { selection, each, sum, now });
		});

		const tally = Effect.fn(function* (
			asker: Person,
			{
				by,
				sum,
				average,
				last,
				trend: asked,
				each,
				...filtered
			}: Filtered & Pick<Counted<AnyResource>, 'by' | 'sum' | 'average' | 'last' | 'trend' | 'each'>
		) {
			const hidden = [by, sum, average, last?.of, last?.by, asked?.by, each?.by].find(
				(field) => field && mayHide(resource, asker)(field)
			);
			if (hidden) return yield* new FieldUnseen({ field: hidden });
			const { filters } = filtered;
			if (each) return yield* tallyForEach(asker, filtered, each, sum);
			const at = yield* Clock.currentTimeMillis;
			const trend = asked && trendOf(asked, filters[asked.by] ?? [], at);
			const selection = yield* select(asker, filtered, { at });
			const earlier = (): ReturnType<typeof select> | undefined => {
				if (!trend) {
					const asked = Object.values(filters).flatMap((values) => values ?? []);
					const ago = agoOf(asked, at);
					return ago === undefined ? undefined : select(asker, filtered, { at, ago });
				}
				const { by, before } = trend;
				return before
					? select(asker, { ...filtered, filters: { ...filters, [by]: [before] } }, { at })
					: undefined;
			};
			const before = yield* earlier() ?? Effect.succeed(null);
			if (last) return yield* lastOf<AnyRecord>(own, { selection, before, last, trend });
			const { parts, ...counted } = yield* tallyOf<AnyRecord>(own, {
				selection,
				before,
				by,
				sum,
				average,
				trend
			});
			const ids = parts.map(({ value }) => String(value));
			const { names } = yield* namesIn(asker, by ?? '', ids);
			return {
				...counted,
				parts: parts.map((part) => ({
					...part,
					label: names.get(String(part.value))?.name ?? null
				}))
			};
		});

		const titleOfPart =
			(names: Names) => (list: string, part: Readonly<Record<string, unknown>>) => {
				const parts = partsIn(sighted.schema.fields[list]);
				const title = parts?.title ?? 'id';
				const languages = textsOf(parts?.part.fields[title]);
				if (languages.length > 0) return labelIn(languages, part[title]);
				if (files.has(`${list}.${title}`)) return fileNameIn(part[title]);
				const name = names.nameOf(`${list}.${title}`, part[title]);
				return name ?? ((part[title] ?? null) as Past);
			};

		const changesFor = (person: Person, names: Names, today: AnyRecord) => {
			const withheldNow = withheldFrom(sighted, person, today);
			return changesWith<AnyRecord>(sighted.schema.fields, {
				valuesOf: (record) => {
					const seen = names.seen(record);
					const withheld = [...withheldNow, ...withheldFrom(sighted, person, record)];
					const shown = compared.flatMap((field) =>
						withheld.includes(field) ? [] : [[field, seen[field] ?? null] as const]
					);
					return Object.fromEntries(shown);
				},
				told: (record, field, value): Past => {
					const reference = references.find((each) => each.field === field);
					if (reference?.isList)
						return names
							.entriesOf(record, reference)
							.map(([, name]) => name)
							.sort(inOrder);
					if (files.has(field)) return fileNameIn(value);
					return names.nameOf(field, value) ?? ((value ?? null) as Past);
				},
				titleOf: titleOfPart(names)
			});
		};

		const offeredAmong = (
			person: Person,
			record: AnyRecord,
			reference: (typeof references)[number]
		) => {
			const ids = heldIn(record, reference);
			if (ids.length === 0) return Effect.succeed([]);
			const where: Where = {
				AND: [offeredTo(holds, person, reference.target), { id: { in: ids } }]
			};
			return Effect.map(reference.table.all({ where }), (found) => found.map(({ id }) => id));
		};

		const pastOf = Effect.fn(function* (
			person: Person,
			event: AnyEvent,
			record: AnyRecord,
			names: Names
		) {
			const then = recordOf(event);
			const hidden = new Set([
				...withheldFrom(sighted, person, record),
				...withheldFrom(sighted, person, then)
			]);
			const locked = new Set(lockedFor(sighted, person, record));
			const offered = new Map(
				yield* Effect.forEach(
					references.filter(({ input }) => !hidden.has(input) && !locked.has(input)),
					(reference) =>
						Effect.map(
							offeredAmong(person, then, reference),
							(ids) => [reference.field, ids] as const
						)
				)
			);
			const [archived, deleted] = [names.archivedIn(then, []), names.deletedAt(then, [])];
			const held = files.size > 0 ? heldFilesIn(yield* stateOf(then.id)) : [];
			const lossOf = (path: string, value: unknown) => {
				if (files.has(path)) {
					const { key } = value as { readonly key: string };
					const isHeld = held.some((file) => file.field === path && file.key === key);
					return isHeld ? undefined : { name: fileNameIn(value) ?? '' };
				}
				const ids = offered.get(path);
				const id = String(value);
				if (!ids || ids.includes(id)) return undefined;
				const name = names.nameOf(path, id);
				const isArchived = archived[path]?.includes(id);
				const now = isArchived ? 'archived' : deleted[path]?.includes(id) ? 'deleted' : undefined;
				return { ...(name !== undefined && { name }), ...(now && ({ now } as const)) };
			};
			const { values, stays } = earlierIn(
				sighted.schema.fields,
				names.seen(then),
				names.seen(record),
				{
					editable,
					taken,
					copies,
					referenceOf: (field) => copiedFrom(sighted.schema, field)?.[0] ?? '',
					hidden,
					locked,
					lossOf,
					titleOf: titleOfPart(names)
				}
			);
			const { labels } = labelsFor({ ...values, id: then.id }, [], names);
			return { values, labels, stays };
		});

		const edit = resource.update?.command as Domain.Command.Any | undefined;
		const edits = edit?.events.map(({ tag }) => tag) ?? [];
		const isMove = (tag: string) => tag === origin.ordering?.Reordered.tag;
		const titleOf = ({ _tag }: AnyEvent) =>
			edits.includes(_tag)
				? null
				: isMove(_tag)
					? 'Moved'
					: wordsOf(_tag.startsWith(aggregateName) ? _tag.slice(aggregateName.length) : _tag);

		const readingOf = (event: AnyEvent, at: number, withheld: readonly string[]) => {
			const { field } = event as unknown as { readonly field: string };
			return {
				title: titleOf(event),
				person: event.by.name,
				message: null,
				changes: [],
				at,
				shown: withheld.includes(field) ? null : field
			};
		};

		const deletedFor = (
			asker: Person,
			id: string,
			{ by, at, progress }: NonNullable<ReturnType<typeof deletionIn>>
		) => {
			if (!seesDeletion(holds, asker, listed, by.id)) return null;
			const { deletion } = origin;
			const mayDelete = deletion !== undefined && holds(asker as never)(deletion.deletes);
			return {
				record: { id },
				withheld: [],
				locked: [],
				labels: {},
				available: availableOn(resource, { id } as never, { holds: () => false, now: at }),
				removed: true,
				archivedReferences: {},
				...(mayDelete && { deletion: progress }),
				history: [{ title: DELETED, person: by.name, message: null, changes: [], at }]
			};
		};

		const revisionOf = (event: AnyEvent) => Number(recordOf(event)['revision']);

		const record = Effect.fn(function* (
			asker: Person,
			{ id, past }: { readonly id: string; readonly past?: number }
		) {
			const { entries: heard } = yield* history.list(id, { order: 'desc' });
			const entries = heard.filter(({ event }) => !isReading(event));
			const [latest] = entries;
			const gone = origin.deletion && deletionIn(entries, origin.deletion);
			if (gone) {
				const deleted = deletedFor(asker, id, gone);
				return deleted && { ...deleted, ...(past !== undefined && { past: null }) };
			}
			const isErased = latest?.event._tag === origin.link?.Deleted.tag;
			const record = newestIn(entries);
			if (!latest || isErased || !record || !(yield* shows(asker, record))) return null;
			const names = yield* namesFor(
				asker,
				entries.map(({ event }) => recordOf(event))
			);
			const withheldNow = withheldFrom(sighted, asker, record);
			const seesSecrets = [...secrets].some((field) => !withheldNow.includes(field));
			const changesOf = changesFor(asker, names, record);
			const row = rowFor(asker, record, names, yield* Clock.currentTimeMillis);
			const available: Readonly<Record<string, Availability>> = row.available;
			const mayGoBack =
				origin.archives &&
				record['archived'] === false &&
				available[resource.update?.actionName ?? '']?._tag === 'Open';
			const sees = (event: AnyEvent) => isInSight(sighted, asker, recordOf(event));
			const opens = (event: AnyEvent) =>
				mayGoBack &&
				!isMove(event._tag) &&
				revisionOf(event) !== revisionOf(latest.event) &&
				recordOf(event)['archived'] === false &&
				sees(event);
			const asked = entries.find(({ event }) => revisionOf(event) === past && opens(event));
			const isFirstPlace = (at: number) => {
				const [move, created] = entries.slice(at, at + 2);
				return (
					move !== undefined &&
					created !== undefined &&
					isMove(move.event._tag) &&
					isFirst(created) &&
					move.envelope.commandId === created.envelope.commandId
				);
			};
			const linkedAt = origin.link
				? entries.findIndex(({ event }) => event._tag === origin.link?.Added.tag)
				: entries.length;
			const written = new Map(
				entriesOf(entries, { sees, messageOf: origin.messageOf }, (before, after) =>
					changesOf(recordOf(before), recordOf(after))
				)
					.filter(({ event }, at) => (at <= linkedAt || sees(event)) && !isFirstPlace(at))
					.map(({ event, ...entry }) => [
						event,
						{
							...entry,
							title: titleOf(event),
							...(origin.archives && { revision: revisionOf(event), opens: opens(event) })
						}
					])
			);
			return {
				...row,
				removed: origin.removedBy.includes(latest.event._tag),
				archivedReferences: names.archivedIn(record, withheldNow),
				...(secretKeys && {
					secrets: {
						closed: yield* secretKeys.closed(
							seesSecrets ? `${origin.aggregate.aggregateName}/${id}` : undefined
						)
					}
				}),
				history: heard.flatMap(({ event, envelope }): HistoryEntry | readonly HistoryEntry[] =>
					isReading(event)
						? readingOf(event, DateTime.toEpochMillis(envelope.at), withheldNow)
						: (written.get(event) ?? [])
				),
				...(past !== undefined && {
					past: asked ? yield* pastOf(asker, asked.event, record, names) : null
				})
			};
		});

		const tags = Effect.fn(function* (asker: Person, field: string, term: string) {
			if (!holds(asker as never)(resource.right.list)) return { entries: [], complete: false };
			const inUse = yield* own.words(yield* select(asker, { search: '', filters: {} }), field);
			const found = inUse.filter((word) => folded(word).includes(term)).sort(inOrder);
			return {
				entries: found.slice(0, FIRST_CHOICES).map((word) => ({ id: word, label: word })),
				complete: term === '' && found.length <= FIRST_CHOICES
			};
		});

		const usedWords = usedWordsOf(own, resource);

		const mayFilterBy = (field: string, viewer: Viewer) =>
			viewer.holds(resource.right.list) &&
			(resource.filters.includes(field) ||
				narrowedOf(resource).some(
					(lens) => lens.filters.includes(field) && mayUse(resource, lens, viewer)
				));

		const maySend = (viewer: Viewer, field: string) =>
			actionsOf(resource).some(
				(action) =>
					viewer.holds(action.right) &&
					inputOutlinesOf(action, sighted.schema).some(
						({ id }) => id === ownerOf(sighted.schema.fields, field)
					)
			);

		const mayChoose = (viewer: Viewer, field: string, target: Listed) =>
			viewer.holds(target.resource().right.list) ||
			mayFilterBy(field, viewer) ||
			maySend(viewer, field);

		const takenAmong = Effect.fn(function* (
			asker: Person,
			field: string,
			ids: readonly string[],
			other: string | undefined
		) {
			const { between } = origin.link ?? {};
			if (!between || other === undefined || !between.includes(field)) return new Set<string>();
			const links = ids.map((id) => linkIdOf(field === between[0] ? [id, other] : [other, id]));
			const found = yield* own.all({
				where: { AND: [rowsFor(sighted, asker), { id: { in: links } }] },
				...within(asker)
			});
			return new Set(found.map((record) => textOf(record, field)));
		});

		const choices = Effect.fn(function* (
			asker: Person,
			{
				field,
				search,
				follows,
				other,
				chosen
			}: {
				readonly field: string;
				readonly search: string;
				readonly follows?: Readonly<Record<string, unknown>>;
				readonly other?: string;
				readonly chosen?: string;
			}
		) {
			if (used.includes(field)) {
				const term = holds(asker as never)(resource.right.list) ? termIn(search) : '';
				const selection = yield* select(asker, { search: '', filters: {} });
				return yield* usedWords({ asker, field, term, selection });
			}
			const reference = offers.find((each) => each.field === field);
			const isTagged = !reference && tagged.includes(field);
			const owner = ownerOf(sighted.schema.fields, field);
			if ((!reference && !isTagged) || mayHide(resource, asker)(owner))
				return yield* new FieldUnseen({ field });
			if (!reference) return yield* tags(asker, field, termIn(search));
			const { target, table } = reference;
			const term = termIn(search);
			const now = yield* Clock.currentTimeMillis;
			const viewer = { person: asker, holds: holds(asker as never), now };
			if (!mayChoose(viewer, field, target)) return { entries: [], complete: term === '' };
			const offer = follows && offersIn(sighted.schema)[field];
			const values = follows && followedFrom(sighted.schema, field, follows);
			const fitting = offer && values && fittingFor(viewer, { own: listed, target }, offer, values);
			const own = {
				schema: sighted.schema,
				id: String(follows?.[field.includes('.') ? RECORD_OF_PART : 'id'] ?? '')
			};
			const isStored = chosen !== undefined && typeof follows?.['id'] === 'string';
			const among = [
				(isStored ? shownTo : offeredTo)(holds, asker, target),
				...(chosen === undefined ? [] : [{ id: chosen }])
			];
			const named = isNamed(target, asker);
			const noteOn = noteFor(target, asker);
			const isSendable = maySend(viewer, field) && !staysClosed(resource, asker, owner);
			const bringsOn = chosen !== undefined && isSendable ? bringsFor(field, asker) : () => ({});
			const title = named ? target.title : 'id';
			const read = (as?: Sought['as']) =>
				Effect.orDie(
					table.page(
						{
							where: { AND: among },
							...(fitting && { asked: [askedWith(viewer, fitting.where, fitting.has, own)] }),
							...byTitle(title, term, as)
						},
						{ by: title, descending: false },
						null,
						FIRST_CHOICES
					)
				);
			const { entries: found, next } = yield* read();
			const begun = term === '' || next === null ? [] : (yield* read('start')).entries;
			const entries = [
				...found,
				...begun.filter(({ id }) => !found.some((record) => record.id === id))
			];
			const detailOn = yield* detailsFor(asker, reference, entries);
			const taken = yield* takenAmong(
				asker,
				field,
				entries.map(({ id }) => id),
				other
			);
			const isInside =
				origin.link?.between.includes(field) === true &&
				origin.link.between.every(
					(end) => offers.find((each) => each.field === end)?.target === target
				);
			const offered = isInside ? entries.filter(({ id }) => id !== other) : entries;
			return {
				entries: offered
					.map((record) => ({
						id: record.id,
						label: (named && titleIn(target, record)) || record.id,
						...noteOn(record),
						...detailOn(record),
						...bringsOn(record),
						...(taken.has(record.id) && { taken: true })
					}))
					.sort(wholeFirst(search))
					.slice(0, FIRST_CHOICES),
				complete: term === '' && next === null
			};
		});

		const past = listed.past
			? pastReaderOf<Person>({
					listed,
					table: yield* openPast(listed),
					ruleFor: (asker) => rowsFor(sighted, asker),
					sighted,
					holds: holds as Holds,
					ends,
					tellerFor: (asker, records) =>
						Effect.map(namesFor(asker, records), (names) => (today) => ({
							nameOf: names.nameOf,
							changesOf: changesFor(asker, names, today)
						}))
				})
			: undefined;

		return {
			page: withRight('list', page),
			lastPage: withRight('lastPage', lastPage),
			after: withRight('list', after),
			seen: (asker: Person, asked: Parameters<typeof seen>[1]) =>
				mayRead(resource, 'record', holds(asker as never))
					? withRight('list', seen)(asker, asked)
					: Effect.fail(new RightMissing({ resource: resourceName })),
			exported: (asker: Person, asked: ExportAsked) =>
				mayExport(resource, holds(asker as never))
					? exported(asker, asked)
					: Effect.fail(new RightMissing({ resource: resourceName })),
			known: withRight('list', known),
			rowsOf,
			shows,
			titles: withRight('list', titles),
			find: withRight('list', find),
			count: withRight('total', count),
			waiting: withRight('list', waiting),
			tally: withRight('tally', tally),
			record: withRight('record', record),
			inSight: withRight('record', rowsInSight),
			file: withRight('record', file),
			pictures: withRight('list', pictures),
			choices: withRight('choices', choices),
			past
		};
	});
};

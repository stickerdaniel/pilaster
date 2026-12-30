import type { HistoryEntry, LinkEntry } from '#repo/core/internal';
import * as Effect from 'effect/Effect';
import type { Changes } from './history.ts';
import type { Holds } from './named.ts';
import type { Listed, Reference } from './origin.ts';
import { positionOf, print } from './paging.ts';
import {
	AT,
	BY,
	ENDED,
	LINK,
	pastIdOf,
	PERSON,
	recordIn,
	TODAY,
	TOLD,
	WHAT,
	type Told
} from './past-rows.ts';
import { seesDeletion, shownTo } from './references.ts';
import { isInSight, seesAll, type AnyRecord, type AnySighted, type Where } from './sight.ts';
import type { Order, Selection, Table, Within } from './store.ts';

const NEWEST_FIRST: Order = { by: AT, descending: true };

export interface PastAsked {
	readonly at: Listed;
	readonly id: string;
	readonly after: string | null;
	readonly take: number;
}

export interface Telling {
	readonly nameOf: (field: string, id: unknown) => string | undefined;
	readonly changesOf: (before: AnyRecord | undefined, after: AnyRecord) => Changes;
}

interface Reading<Asker> {
	readonly listed: Listed;
	readonly table: Table<AnyRecord>;
	readonly ruleFor: (asker: Asker) => Where;
	readonly sighted: AnySighted;
	readonly holds: Holds;
	readonly ends: readonly Reference[];
	readonly tellerFor: (
		asker: Asker,
		records: readonly AnyRecord[]
	) => Effect.Effect<(today: AnyRecord) => Telling>;
}

const ofLink = (where: Where): Where => {
	const { AND, OR, NOT, ...fields } = where;
	return {
		...(AND && { AND: AND.map(ofLink) }),
		...(OR && { OR: OR.map(ofLink) }),
		...(NOT && { NOT: ofLink(NOT) }),
		...Object.fromEntries(
			Object.entries(fields).map(([field, wanted]) => [field === 'id' ? LINK : field, wanted])
		)
	};
};

const seqIn = (id: string) => Number(id.slice(id.lastIndexOf(':') + 1));

const isTold = (value: HistoryEntry['changes'][number]['after']) =>
	value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);

export const pastReaderOf = <Asker extends { readonly id: string }>({
	listed: { resourceName, past },
	table,
	ruleFor,
	sighted,
	holds,
	ends,
	tellerFor
}: Reading<Asker>) => {
	const selectionFor = (
		asker: Asker,
		own: readonly Reference[],
		id: string
	): Selection<AnyRecord> => {
		const rule = ruleFor(asker);
		const shown = Object.fromEntries(
			ends.map(({ field, target }) => [
				field,
				{ table: target.shape.name, where: shownTo(holds, asker, target) }
			])
		) as unknown as Within;
		const today = {
			table: past?.table ?? '',
			where: { AND: [{ [WHAT]: TODAY }, rule] } as Where
		};
		const live = {
			where: { AND: [{ [WHAT]: { in: TOLD } }, ofLink(rule)] } as Where,
			within: { ...shown, [LINK]: today } as Within
		};
		const ended = own.flatMap(({ field }) => {
			const other = ends.find((end) => end.field !== field);
			if (!other || !seesDeletion(holds, asker, other.target, asker.id)) return [];
			const isWhole = seesAll(sighted, asker) && seesAll(other.target.origin.sighted, asker);
			return [
				{
					where: {
						[field]: id,
						[WHAT]: ENDED,
						...(!isWhole && { [PERSON]: asker.id })
					} as Where,
					within: { [field]: shown[field] } as Within
				}
			];
		});
		return {
			where: { OR: own.map(({ field }) => ({ [field]: id })) } as Where,
			either: [live, ...ended]
		};
	};

	const entryOf = (
		{ through, other }: { readonly through: string; readonly other: string },
		row: AnyRecord,
		before: AnyRecord | undefined,
		telling: Telling | undefined
	): LinkEntry => {
		const what = row[WHAT] as Told | typeof ENDED;
		const told = {
			resource: resourceName,
			through,
			person: String(row[BY]),
			at: Number(row[AT])
		};
		if (!telling || what === ENDED)
			return { ...told, what: ENDED, link: null, other: null, values: [], changes: [] };
		const record = recordIn(row);
		const isAlone = what === 'added' || (what === 'updated' && !before);
		return {
			...told,
			what,
			link: record.id,
			other: telling.nameOf(other, record[other]) ?? null,
			values: isAlone
				? telling
						.changesOf(undefined, record)
						.filter(({ after }) => isTold(after))
						.map(({ field, part, after }) => ({
							field,
							...(part !== undefined && { part }),
							value: after
						}))
				: [],
			changes: what === 'updated' && before ? telling.changesOf(before, record) : []
		};
	};

	return Effect.fn(function* (asker: Asker, { at, id, after, take }: PastAsked) {
		const own = ends.filter(({ target }) => target === at);
		const { entries, next } = yield* table.page(
			selectionFor(asker, own, id),
			NEWEST_FIRST,
			after,
			take
		);
		const live = entries.filter((row) => row[WHAT] !== ENDED);
		const formerOf = (row: AnyRecord) => pastIdOf(String(row[LINK]), seqIn(row.id) - 1);
		const wanted = live.flatMap((row) => [
			String(row[LINK]),
			...(row[WHAT] === 'updated' ? [formerOf(row)] : [])
		]);
		const found = new Map(
			(live.length === 0
				? []
				: yield* table.all({ where: { id: { in: [...new Set(wanted)] } } as Where })
			).map((row) => [row.id, row])
		);
		const seenBefore = (row: AnyRecord) => {
			const former = row[WHAT] === 'updated' && found.get(formerOf(row));
			const record = former && recordIn(former);
			return record && isInSight(sighted, asker, record) ? record : undefined;
		};
		const records = live.flatMap((row) => [recordIn(row), seenBefore(row) ?? []].flat());
		const tellerOf = yield* tellerFor(asker, records);
		return {
			next,
			entries: entries.flatMap((row) => {
				const through = own.find(({ field }) => row[field] === id)?.field ?? '';
				const other = ends.find(({ field }) => field !== through)?.field ?? '';
				const isEnded = row[WHAT] === ENDED;
				const today = found.get(String(row[LINK]));
				if (!isEnded && !today) return [];
				const telling = today && tellerOf(recordIn(today));
				return [
					{
						cursor: print(positionOf(Number(row[AT]), row.id)),
						entry: entryOf({ through, other }, row, seenBefore(row), telling)
					}
				];
			})
		};
	});
};

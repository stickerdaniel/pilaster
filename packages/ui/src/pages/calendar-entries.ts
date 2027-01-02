import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import {
	barsIn,
	blocksOn,
	dayOn,
	daysAfter,
	daysIn,
	entryId,
	headOn,
	instantOf,
	longDayOn,
	mondayOf,
	mondaysIn,
	weekFrom,
	weekOfMonth,
	type Bar,
	type CalendarColumn,
	type CalendarEntry,
	type CalendarView,
	type MonthWeek
} from '#repo/components/internal';
import { pluralOf, type Calendar } from '#repo/core/internal';
import { changesAfter, readAt } from '../action/changes.ts';
import { refusalIn } from '../resource/resource-queries.ts';
import type { AskedWeek } from '../resource/week.ts';
import { roomsOf, type OfferedRoom, type Room } from './calendar-rooms.ts';
import { isTicked, NO_ROOM, type CalendarState, type Ticks } from './calendar-state.ts';
import { labelsOf, valuesOf, type AnyRow, type Kit } from './kit.ts';
import { applySaved, type SavedChange } from './saved.ts';

interface Week {
	readonly entries: readonly AnyRow[];
	readonly more: boolean;
}
export type WeekResult = AsyncResult.AsyncResult<Week, { readonly _tag: string }>;
export interface Weeks {
	readonly get: (asked: AskedWeek) => Option.Option<{ readonly result: WeekResult }>;
}

export const weekAt = (monday: string, beside: AskedWeek['beside'] = null): AskedWeek => ({
	from: instantOf(monday),
	to: instantOf(daysAfter(monday, 7)),
	beside
});

export const mondaysOf = (view: CalendarView, day: string) =>
	view === 'month' ? mondaysIn(day) : [mondayOf(day)];

export interface Offered {
	readonly entries: readonly OfferedRoom[];
	readonly complete: boolean;
}

export const narrowedTo = (
	{ only, ids }: Ticks,
	entries: readonly OfferedRoom[],
	rooms: readonly Room[]
): AskedWeek['beside'] => {
	const offered = new Set(entries.map(({ id }) => id));
	const ticked = only ? ids : rooms.flatMap(({ id }) => (isTicked({ only, ids }, id) ? [id] : []));
	const isKnown = ticked.every((id) => id === NO_ROOM || offered.has(id));
	const isPart = only || ids.length > 0;
	return isPart && isKnown && ticked.some((id) => offered.has(id))
		? ticked.toSorted().map((id) => (id === NO_ROOM ? null : id))
		: null;
};

const answerOf = (weeks: Weeks, asked: AskedWeek, refusedAt: number) =>
	Option.flatMap(weeks.get(asked), ({ result }) =>
		refusalIn(result) || readAt(result) <= refusedAt
			? Option.none()
			: Option.map(AsyncResult.value(result), (answer) => ({ ...answer, result }))
	);

interface Spot {
	readonly id: string;
	readonly entry: string;
	readonly column: number;
	readonly at: number;
}

export const roomKey = (id: string) => id || 'none';

export const calendarEntriesOf = (kit: Kit, calendar: Calendar) => {
	const { resource } = kit;
	const { start, end, beside, where } = calendar;
	const marks = Object.entries(calendar.outlined);

	const textOf = (row: AnyRow, id: string) => {
		const field = kit.field(id);
		const label = labelsOf(row)[id];
		if (field.relation && !label) return '';
		return field.text({ value: valuesOf(row.record)[id] as never, label }).trim();
	};

	const isSeen = ({ record, withheld }: AnyRow, person: string) => {
		const values = valuesOf(record);
		return (id: string) => !kit.isHidden(id, person, values, withheld);
	};

	const isDeleted = ({ record, deleted }: AnyRow, id: string) => {
		const ids = deleted?.[id];
		return (
			ids !== undefined && [valuesOf(record)[id]].flat().every((held) => ids.includes(`${held}`))
		);
	};

	const namesOf = (row: AnyRow, person: string) =>
		calendar.name.filter(isSeen(row, person)).flatMap((id) => {
			const text = isDeleted(row, id) ? '' : textOf(row, id);
			return text === '' ? [] : [{ id, text }];
		});

	const markOf = (row: AnyRow, person: string) => {
		const values = valuesOf(row.record);
		const sees = isSeen(row, person);
		return marks.length > 0 && marks.every(([id, among]) => sees(id) && among?.includes(values[id]))
			? marks.map(([id]) => textOf(row, id)).join(', ')
			: undefined;
	};

	const roomIn = ({ record }: AnyRow) => {
		const id = beside === undefined ? undefined : valuesOf(record)[beside];
		return typeof id === 'string' ? id : NO_ROOM;
	};

	const fits = ({ record }: AnyRow) =>
		Object.entries(where).every(([id, among]) => among?.includes(valuesOf(record)[id]));

	const entryOf = (
		row: AnyRow,
		person: string,
		room: Pick<Room, 'name' | 'color'> | undefined
	): CalendarEntry => {
		const [first, next] = namesOf(row, person);
		const values = valuesOf(row.record);
		return {
			id: row.record.id,
			from: Number(values[start]),
			to: Number(values[end]),
			title: first?.text ?? kit.titleOf(row, person),
			place: room?.name,
			detail: next?.id === beside ? undefined : next?.text,
			color: room?.color ?? 1,
			outlined: markOf(row, person)
		};
	};

	const readIn = (
		mondays: readonly string[],
		{
			weeks,
			narrowed,
			beside: asked,
			isWhole,
			saved,
			refusedAt
		}: {
			readonly weeks: Weeks;
			readonly narrowed: Weeks;
			readonly beside: AskedWeek['beside'];
			readonly isWhole: boolean;
			readonly saved: readonly SavedChange[];
			readonly refusedAt: number;
		}
	) => {
		const rows = new Map<string, AnyRow>();
		const cut = new Set<string>();
		let isRead = true;
		for (const monday of mondays) {
			const whole = answerOf(weeks, weekAt(monday), refusedAt);
			if (Option.isNone(whole)) {
				isRead = false;
				continue;
			}
			const part =
				whole.value.more && asked
					? answerOf(narrowed, weekAt(monday, asked), refusedAt)
					: Option.none<Week & { readonly result: WeekResult }>();
			if (whole.value.more && !(isWhole && Option.exists(part, ({ more }) => !more)))
				cut.add(monday);
			for (const { entries, result } of [whole.value, ...Option.toArray(part)]) {
				const changes = changesAfter(saved, result);
				for (const row of entries) {
					const now = applySaved(resource, row, changes);
					if (now && fits(now)) rows.set(now.record.id, now);
				}
			}
		}
		return { rows, cut, isRead };
	};

	const relation = beside === undefined ? undefined : kit.field(beside);
	const named = relation?.title.toLowerCase() ?? '';
	const noun = kit.relatedBy(relation?.relation)?.noun ?? { one: named, other: pluralOf(named) };

	const roomsAmong = (
		offered: Offered,
		rows: ReadonlyMap<string, AnyRow>,
		picked: readonly OfferedRoom[]
	) =>
		beside === undefined
			? []
			: roomsOf(
					offered.entries,
					[...rows.values()].map((row) => ({ id: roomIn(row), label: labelsOf(row)[beside] })),
					`No ${noun.one}`,
					picked
				);

	return { noun, namesOf, roomIn, entryOf, readIn, roomsAmong };
};
export type CalendarEntries = ReturnType<typeof calendarEntriesOf>;

export interface Drawn {
	readonly view: CalendarView;
	readonly days: readonly string[];
	readonly columns: readonly CalendarColumn[];
	readonly bars: ReadonlyArray<Bar<CalendarEntry>>;
	readonly weeks: readonly MonthWeek[];
	readonly spots: readonly Spot[];
}

const weekDrawn = (
	days: readonly string[],
	entries: readonly CalendarEntry[],
	cut: ReadonlySet<string>
) => {
	const columns = days.map((day): CalendarColumn => ({
		key: day,
		day,
		blocks: blocksOn(day, entries),
		cut: cut.has(mondayOf(day)),
		head: headOn(day)
	}));
	return { columns, bars: barsIn(days, entries) };
};

const dayDrawn = (
	day: string,
	rooms: readonly Room[],
	entries: ReadonlyArray<CalendarEntry & { readonly room: string }>,
	cut: ReadonlySet<string>,
	takesNone: boolean
) => {
	const isCut = cut.has(mondayOf(day));
	const own = rooms.map(({ id }) => entries.filter(({ room }) => room === id));
	const columns = rooms.map(({ id, name, note, color }, index): CalendarColumn => ({
		key: roomKey(id),
		day,
		blocks: blocksOn(day, own[index] ?? []),
		cut: isCut,
		closed: id === NO_ROOM && !takesNone,
		head: { name, note, color }
	}));
	const bars = own.flatMap((entries, index) =>
		barsIn([day], entries).map((bar) => ({ ...bar, first: index, last: index }))
	);
	return { columns, bars };
};

const spotsOnGrid = (
	columns: readonly CalendarColumn[],
	bars: ReadonlyArray<Bar<CalendarEntry>>
) => [
	...bars.map(({ span, first, lane }) => ({
		id: entryId(columns[first]?.key ?? '', span.id),
		entry: span.id,
		column: first,
		at: lane - 1000
	})),
	...columns.flatMap(({ key, blocks }, column) =>
		blocks.map(({ span, top, left }) => ({
			id: entryId(key, span.id),
			entry: span.id,
			column,
			at: top + left
		}))
	)
];

const spotsInMonth = (weeks: readonly MonthWeek[]) =>
	weeks.flatMap(({ monday, bars, days }, row) => [
		...bars.map(({ span, first, lane }) => ({
			id: entryId(monday, span.id),
			entry: span.id,
			column: first,
			at: row * 1000 + lane
		})),
		...days.flatMap(({ spans, reserved }, column) =>
			spans.map((span, index) => ({
				id: entryId(monday, span.id),
				entry: span.id,
				column,
				at: row * 1000 + reserved + index
			}))
		)
	]);

export const drawnFor = (
	{ view, day }: Pick<CalendarState, 'view' | 'day'>,
	{
		rooms,
		entries,
		cut,
		lines,
		takesNone
	}: {
		readonly rooms: readonly Room[];
		readonly entries: ReadonlyArray<CalendarEntry & { readonly room: string }>;
		readonly cut: ReadonlySet<string>;
		readonly lines: number;
		readonly takesNone: boolean;
	}
): Drawn => {
	const days = daysIn(view, day);
	if (view === 'month') {
		const weeks = mondaysIn(day).map((monday): MonthWeek => ({
			monday,
			cut: cut.has(monday),
			...weekOfMonth(weekFrom(monday), entries, lines)
		}));
		return { view, days, columns: [], bars: [], weeks, spots: spotsInMonth(weeks) };
	}
	const { columns, bars } =
		view === 'day' && rooms.length > 0
			? dayDrawn(day, rooms, entries, cut, takesNone)
			: weekDrawn(days, entries, cut);
	return { view, days, columns, bars, weeks: [], spots: spotsOnGrid(columns, bars) };
};

export const titleFor = (view: CalendarView, day: string, phone: boolean, period: string) => {
	if (view === 'day') return phone ? dayOn(day) : longDayOn(day);
	return period;
};

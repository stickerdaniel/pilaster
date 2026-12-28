import * as Schema from 'effect/Schema';
import { colorOf, type NewEntry } from '#repo/components/internal';
import type { Calendar } from '#repo/core/internal';
import { fromInput, toInput } from '#repo/fields/internal';
import { roomKey, type CalendarEntries } from './calendar-entries.ts';
import type { Room } from './calendar-rooms.ts';
import { NO_ROOM } from './calendar-state.ts';
import { TypedAhead, type AnyRow, type Kit } from './kit.ts';
import { SavedChange } from './saved.ts';

const mapped = <Value, Next>(
	values: Readonly<Record<string, Value>>,
	next: (value: Value, id: string) => Next
) => Object.fromEntries(Object.entries(values).map(([id, value]) => [id, next(value, id)]));

const QUARTER = 15 * 60_000;

export const NewInCalendar = Schema.Struct({
	turn: Schema.Int,
	open: Schema.Boolean,
	leaves: Schema.Boolean,
	given: Schema.Record(Schema.String, Schema.Struct({ id: Schema.String, label: Schema.String })),
	typed: TypedAhead,
	saved: Schema.NullOr(SavedChange),
	awaits: Schema.Boolean
});
type NewInCalendar = typeof NewInCalendar.Type;

export const calendarNewOf = (
	kit: Kit,
	{ start, end, beside }: Calendar,
	{ namesOf }: CalendarEntries
) => {
	const asked = kit.create ? kit.inputs(kit.create) : {};

	const begun = (
		before: NewInCalendar | null,
		{ from, to }: { readonly from: number; readonly to: number },
		room: Room | undefined,
		person: string
	): NewInCalendar => {
		const known = {
			[start]: { id: toInput(from), label: '' },
			[end]: { id: toInput(to), label: '' },
			...(beside !== undefined &&
				room !== undefined &&
				room.id !== NO_ROOM && { [beside]: { id: room.id, label: room.name } })
		};
		const given = Object.fromEntries(
			Object.entries(known).filter(([id]) => id in asked && !kit.staysClosed(id, person))
		);
		const typed = {
			drafts: mapped(given, ({ id }) => id),
			labels: mapped(given, ({ label }) => label)
		};
		return {
			turn: (before?.turn ?? 0) + 1,
			open: true,
			leaves: false,
			given,
			typed,
			saved: null,
			awaits: false
		};
	};

	const roomIn = ({ typed }: NewInCalendar, rooms: ReadonlyMap<string, Room>) => {
		const id = (beside !== undefined && typed.drafts[beside]) || NO_ROOM;
		if (id === NO_ROOM) return { id, color: beside === undefined ? 1 : 0, note: undefined };
		const { color = colorOf(id), note } = rooms.get(id) ?? {};
		return { id, color, note };
	};

	const entryIn = (
		entered: NewInCalendar,
		rooms: ReadonlyMap<string, Room>,
		person: string
	): NewEntry | undefined => {
		const { drafts, labels } = entered.typed;
		const [from, to] = [start, end].map((id) => fromInput(drafts[id] ?? '')) as [number, number];
		if (Number.isNaN(from)) return undefined;
		const values = mapped(drafts, (draft, id) => asked[id]?.parse(draft));
		const row = { record: { ...values, id: '' }, labels } as unknown as AnyRow;
		const [title] = namesOf(row, person);
		const { id, color } = roomIn(entered, rooms);
		return {
			from,
			to: to > from ? to : from + QUARTER,
			column: roomKey(id),
			title: title?.text ?? `New ${kit.noun.one}`,
			color
		};
	};

	return { begun, roomIn, entryIn };
};

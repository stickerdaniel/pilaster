import { colorAt, colorOf } from '#repo/components/internal';
import { folded, inOrder } from '#repo/core/internal';
import { NO_ROOM } from './calendar-state.ts';

export interface Room {
	readonly id: string;
	readonly name: string;
	readonly detail?: string | undefined;
	readonly note: string | undefined;
	readonly color: number;
}

export interface OfferedRoom {
	readonly id: string;
	readonly label: string;
	readonly detail?: string;
	readonly note?: string;
}

export const roomFrom = ({ id, label, detail, note }: OfferedRoom, color = colorOf(id)): Room => ({
	id,
	name: label || id,
	detail,
	note: [detail, note].filter(Boolean).join(', ') || undefined,
	color
});

export const roomsOf = (
	offered: readonly OfferedRoom[],
	booked: ReadonlyArray<{ readonly id: string | null; readonly label: string | undefined }>,
	without: string,
	picked: readonly OfferedRoom[] = []
): readonly Room[] => {
	const first = offered.map((choice, index) => roomFrom(choice, colorAt(index)));
	const known = new Set(offered.map(({ id }) => id));
	const others = new Map<string, Room>(
		picked.flatMap((choice) =>
			choice.id === NO_ROOM || known.has(choice.id) ? [] : [[choice.id, roomFrom(choice)]]
		)
	);
	for (const { id, label } of booked)
		if (id && !known.has(id)) {
			const room = others.get(id) ?? roomFrom({ id, label: '' });
			others.set(id, { ...room, name: label || room.name });
		}
	const sorted = [...others.values()].sort((a, b) => inOrder(a.name, b.name));
	const isWithout = booked.some(({ id }) => !id);
	return [
		...first,
		...sorted,
		...(isWithout ? [{ ...roomFrom({ id: NO_ROOM, label: without }), color: 0 }] : [])
	];
};

export const roomsFound = (
	rooms: readonly Room[],
	text: string,
	found: readonly OfferedRoom[],
	isKept: (id: string) => boolean
) => {
	const word = folded(text).trim();
	if (word === '') return rooms;
	const told = new Map(found.map((choice) => [choice.id, choice]));
	return rooms
		.filter(({ id, name }) => folded(name).includes(word) || told.has(id) || isKept(id))
		.map((room) => {
			const choice = told.get(room.id);
			return choice && !room.detail ? roomFrom(choice, room.color) : room;
		});
};

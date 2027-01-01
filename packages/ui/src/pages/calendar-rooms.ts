import { colorAt, colorOf } from '#repo/components/internal';
import { folded, inOrder } from '#repo/core/internal';
import { NO_ROOM } from './calendar-state.ts';

export interface Room {
	readonly id: string;
	readonly name: string;
	readonly note: string | undefined;
	readonly color: number;
}

export interface OfferedRoom {
	readonly id: string;
	readonly label: string;
	readonly note?: string;
}

const nameOf = ({ id, label }: { readonly id: string; readonly label?: string | undefined }) =>
	label || id;

export const roomsOf = (
	offered: readonly OfferedRoom[],
	booked: ReadonlyArray<{ readonly id: string | null; readonly label: string | undefined }>,
	without: string,
	picked: readonly OfferedRoom[] = []
): readonly Room[] => {
	const first = offered.map((choice, index) => ({
		id: choice.id,
		name: nameOf(choice),
		note: choice.note,
		color: colorAt(index)
	}));
	const known = new Set(offered.map(({ id }) => id));
	const others = new Map<string, Room>(
		picked.flatMap(({ id, label, note }) =>
			id === NO_ROOM || known.has(id)
				? []
				: [[id, { id, name: label || id, note, color: colorOf(id) }]]
		)
	);
	for (const { id, label } of booked)
		if (id && !known.has(id))
			others.set(id, {
				id,
				name: label || others.get(id)?.name || id,
				note: others.get(id)?.note,
				color: colorOf(id)
			});
	const sorted = [...others.values()].sort((a, b) => inOrder(a.name, b.name));
	const isWithout = booked.some(({ id }) => !id);
	return [
		...first,
		...sorted,
		...(isWithout ? [{ id: NO_ROOM, name: without, note: undefined, color: 0 }] : [])
	];
};

export const roomsFound = (
	rooms: readonly Room[],
	text: string,
	found: readonly string[],
	isKept: (id: string) => boolean
) => {
	const word = folded(text).trim();
	if (word === '') return rooms;
	return rooms.filter(
		({ id, name }) => folded(name).includes(word) || found.includes(id) || isKept(id)
	);
};

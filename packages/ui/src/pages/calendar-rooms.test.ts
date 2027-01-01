import { expect, test } from 'vitest';
import { roomsFound, roomsOf } from './calendar-rooms.ts';

const named = (...names: readonly string[]) => names.map((label) => ({ id: label, label }));
const namesOf = (rooms: ReturnType<typeof roomsOf>) => rooms.map(({ name }) => name);

test('the rooms of the bookings stand in the order of their folded letters', () => {
	const rooms = roomsOf([], named('Zebra', 'Österreich', 'Ostern', 'Ärzte', 'Arzt'), 'No room');
	expect(namesOf(rooms)).toEqual(['Arzt', 'Ärzte', 'Ostern', 'Österreich', 'Zebra']);
});

test.each(['muller', 'MÜLLER', ' müller '])('a person who types %j finds both rooms', (typed) => {
	const rooms = roomsOf(named('Müller', 'Muller', 'Meier'), [], 'No room');
	expect(namesOf(roomsFound(rooms, typed, [], () => false))).toEqual(['Müller', 'Muller']);
});

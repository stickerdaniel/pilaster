import type { Tally } from '#repo/core';
import type { Booking } from '../booking.ts';
import type { FixtureSet } from '../fixtures.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const NOON = Date.UTC(2027, 0, 4, 12);

type Named = Omit<Tally['parts'][number], 'count'>;

export const bookingsAround = (set: FixtureSet) => {
	const [red, blue, green] = set.rooms.map(({ id, name }) => ({ value: id, label: name })) as [
		Named,
		Named,
		Named
	];
	const ending = (
		days: number,
		{ hours = 0, room = red, status = 'confirmed' as Booking['status'], personId = '6' } = {}
	) => {
		const end = NOON + days * DAY + hours * HOUR;
		return { roomId: String(room.value), start: end - HOUR, end, status, personId };
	};
	const bookingsOf = (given: ReadonlyArray<ReturnType<typeof ending>>) =>
		given
			.toSorted((a, b) => a.end - b.end)
			.map((changes, index): Booking => ({
				...(set.bookings[index] as Booking),
				...changes,
				revision: changes.status === 'requested' ? 1 : 2
			}));
	const BOOKINGS = bookingsOf([
		ending(-30, { room: green }),
		ending(-30, { hours: 1, personId: '9' }),
		ending(-3, { room: blue }),
		ending(0, { room: blue }),
		ending(0, { hours: 1 }),
		ending(-60, { room: green }),
		ending(-60, { hours: 1 }),
		ending(-1, { status: 'declined' }),
		ending(-1, { room: green, status: 'requested' }),
		ending(1, { status: 'requested' })
	]);
	return { red, blue, ending, bookingsOf, BOOKINGS };
};

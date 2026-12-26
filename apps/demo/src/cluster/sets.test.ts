import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import { expect, test } from 'vitest';
import { bookingHistory } from '../demo.ts';
import { generateSet, SET_NAMES } from '../fixtures.ts';

const REFERENCE = Date.UTC(2027, 0, 4, 12);

test.each(SET_NAMES)('every event of set %s has happened, and a room has them in order', (name) => {
	const set = Effect.runSync(generateSet(name, REFERENCE));
	const rooms = [...bookingHistory(set, REFERENCE).values()].map((events) =>
		events.map(({ at }) => DateTime.toEpochMillis(at))
	);

	expect(set.bookings).toHaveLength({ few: 3, S: 1000, L: 37_000 }[name]);
	expect(rooms.flat().length).toBeGreaterThan(set.bookings.length);
	expect(rooms.flat().filter((at) => at > REFERENCE)).toEqual([]);
	expect(rooms).toEqual(rooms.map((times) => times.toSorted((a, b) => a - b)));
});

import * as Effect from 'effect/Effect';
import { expect, test } from 'vitest';
import { generateFixtures } from './fixtures.ts';

const REFERENCE = Date.UTC(2027, 0, 4, 12);
const DAY = 86_400_000;
const generate = (reference: number, bookings: number) =>
	Effect.runSync(generateFixtures(reference, bookings));

test('set S holds the agreed numbers', () => {
	const { rooms, persons, teams, bookings } = generate(REFERENCE, 1000).set;

	expect([rooms, persons, teams, bookings].map(({ length }) => length)).toEqual([35, 50, 8, 1000]);
	expect(rooms.filter(({ icom }) => icom)).toHaveLength(5);
	expect(new Set(bookings.map(({ status }) => status)).size).toBe(4);
});

test('the 30 locations have one order by name and one by floor', () => {
	const { set, manifest } = generate(REFERENCE, 1000);

	expect(set.locations).toHaveLength(30);
	expect(new Set(set.locations.map(({ name }) => name)).size).toBe(30);
	expect(new Set(set.locations.map(({ floor }) => floor)).size).toBe(30);
	expect(manifest.L1.locationIds).toHaveLength(25);
	expect(manifest.L2.locationIds).toHaveLength(25);
	expect(manifest.L2.locationIds).not.toEqual(manifest.L1.locationIds);
});

const nextDay = (day: string) => new Date(Date.parse(day) + DAY).toISOString().slice(0, 10);

test('a later reference instant moves the times and keeps ids, order and relations', () => {
	const now = generate(REFERENCE, 1000).set;
	const later = generate(REFERENCE + DAY, 1000).set;

	expect(later).toEqual({
		...now,
		accounts: now.accounts.map((account) => ({
			...account,
			createdAt: account.createdAt + DAY,
			changedAt: account.changedAt && account.changedAt + DAY
		})),
		bookings: now.bookings.map((booking) => ({
			...booking,
			start: booking.start + DAY,
			end: booking.end + DAY
		})),
		repairs: now.repairs.map(({ due, ...repair }) => ({
			...repair,
			due: due && nextDay(due)
		})),
		quotes: now.quotes.map((quote) => ({ ...quote, day: nextDay(quote.day) }))
	});
});

test('set L comes from the same generator with a complete manifest', () => {
	const { set, manifest } = generate(REFERENCE, 37_000);

	expect(set.bookings).toHaveLength(37_000);
	expect(manifest.B3.bookingIds).toHaveLength(3);
	expect(manifest.R4.bookingIds).toHaveLength(25);
});

test.each([
	[100, 'B2'],
	[300, 'B3'],
	[800, 'R4']
])('%i bookings break the manifest at task %s', (bookings, task) => {
	const failure = Effect.runSync(Effect.flip(generateFixtures(REFERENCE, bookings)));

	expect(failure).toMatchObject({ _tag: 'ManifestBroken', task });
});

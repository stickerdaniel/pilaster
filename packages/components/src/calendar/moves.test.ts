import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import {
	dragged,
	endedAt,
	extended,
	freeAt,
	freeBetween,
	movedByDays,
	movedTo,
	nextFree,
	shifted
} from './moves.ts';

beforeAll(() => vi.stubEnv('TZ', 'Europe/Berlin'));
afterAll(() => vi.unstubAllEnvs());

const time = (from: string, to: string) => ({ from: Date.parse(from), to: Date.parse(to) });
const HOUR = 60;

test.each([
	[
		'a booking of 1 to 4 AM ends at 5 AM on the day that skips an hour',
		time('2026-03-28T01:00+01:00', '2026-03-28T04:00+01:00'),
		{ day: '2026-03-29', minute: HOUR },
		time('2026-03-29T01:00+01:00', '2026-03-29T05:00+02:00')
	],
	[
		'a start at 2:30 that the clock skips goes to 3:30',
		time('2026-03-28T10:00+01:00', '2026-03-28T11:00+01:00'),
		{ day: '2026-03-29', minute: 2.5 * HOUR },
		time('2026-03-29T03:30+02:00', '2026-03-29T04:30+02:00')
	],
	[
		'a booking of 1 to 4 AM ends at 3 AM on the day that has an hour twice',
		time('2026-10-24T01:00+02:00', '2026-10-24T04:00+02:00'),
		{ day: '2026-10-25', minute: HOUR },
		time('2026-10-25T01:00+02:00', '2026-10-25T03:00+01:00')
	],
	[
		'a booking keeps the second 2:30 of a day when it stays there',
		time('2026-10-25T02:30+01:00', '2026-10-25T03:30+01:00'),
		{ day: '2026-10-25', minute: 2.5 * HOUR },
		time('2026-10-25T02:30+01:00', '2026-10-25T03:30+01:00')
	],
	[
		'a start before midnight belongs to the day before',
		time('2026-12-28T10:00+01:00', '2026-12-28T12:00+01:00'),
		{ day: '2026-12-28', minute: -HOUR },
		time('2026-12-27T23:00+01:00', '2026-12-28T01:00+01:00')
	]
])('%s', (_, booking, wall, moved) => {
	expect(movedTo(booking, wall)).toEqual(moved);
});

test.each([
	[
		'the day of 23 hours',
		time('2026-03-28T00:00+01:00', '2026-03-29T00:00+01:00'),
		time('2026-03-29T00:00+01:00', '2026-03-30T00:00+02:00')
	],
	[
		'the day of 25 hours',
		time('2026-10-24T00:00+02:00', '2026-10-25T00:00+02:00'),
		time('2026-10-25T00:00+02:00', '2026-10-26T00:00+01:00')
	]
])('a whole day stays a whole day on %s', (_, booking, moved) => {
	expect(movedByDays(booking, 1)).toEqual(moved);
	expect(movedByDays(moved, -1)).toEqual(booking);
});

test('two days that end at 6 PM keep both times on the wall', () => {
	expect(movedByDays(time('2026-03-27T09:00+01:00', '2026-03-28T18:00+01:00'), 1)).toEqual(
		time('2026-03-28T09:00+01:00', '2026-03-29T18:00+02:00')
	);
});

test('a new end is at least 15 minutes after the start', () => {
	const booking = time('2026-12-28T10:00+01:00', '2026-12-28T12:00+01:00');
	expect(endedAt(booking, { day: '2026-12-28', minute: 13 * HOUR })).toEqual(
		time('2026-12-28T10:00+01:00', '2026-12-28T13:00+01:00')
	);
	expect(endedAt(booking, { day: '2026-12-28', minute: 9 * HOUR })).toEqual(
		time('2026-12-28T10:00+01:00', '2026-12-28T10:15+01:00')
	);
	expect(endedAt(booking, { day: '2026-12-28', minute: 24 * HOUR })).toEqual(
		time('2026-12-28T10:00+01:00', '2026-12-29T00:00+01:00')
	);
});

test('a hold of the lower edge without a move leaves the second 2:30 of a day', () => {
	const night = time('2026-10-25T00:00+02:00', '2026-10-25T02:30+01:00');
	expect(endedAt(night, { day: '2026-10-25', minute: 2.5 * HOUR })).toEqual(night);
});

test('a new end at a time that comes twice is the one after the start', () => {
	const late = time('2026-10-25T02:15+01:00', '2026-10-25T04:00+01:00');
	expect(endedAt(late, { day: '2026-10-25', minute: 2.75 * HOUR }).to).toBe(
		Date.parse('2026-10-25T02:45+01:00')
	);
	const early = time('2026-10-25T01:00+02:00', '2026-10-25T04:00+01:00');
	expect(endedAt(early, { day: '2026-10-25', minute: 2.75 * HOUR }).to).toBe(
		Date.parse('2026-10-25T02:45+02:00')
	);
});

const TUESDAY = '2026-12-29';
const odd = time('2026-12-29T10:05+01:00', '2026-12-29T10:50+01:00');
const piece = { day: TUESDAY, top: 605, bottom: 650, cut: undefined } as const;

test.each([
	['to the next quarter of an hour', TUESDAY, 20, '2026-12-29T10:30+01:00'],
	['to another day at its own minute', '2026-12-31', 5, '2026-12-31T10:05+01:00'],
	['to the start of the day and no further', TUESDAY, -900, '2026-12-29T00:00+01:00'],
	['to the last quarter of the day and no further', TUESDAY, 900, '2026-12-29T23:45+01:00']
])('a drag leads %s', (_, day, by, start) => {
	const moved = dragged(odd, piece, { day, by });
	expect(moved.from).toBe(Date.parse(start));
	expect(moved.to - moved.from).toBe(45 * 60_000);
});

test('a drag at the part after midnight moves the whole booking', () => {
	const party = time('2026-12-28T22:00+01:00', '2026-12-29T02:00+01:00');
	const after = { day: TUESDAY, top: 0, bottom: 120, cut: 'start' } as const;
	expect(dragged(party, after, { day: TUESDAY, by: -60 })).toEqual(
		time('2026-12-28T21:00+01:00', '2026-12-29T01:00+01:00')
	);
	expect(dragged(party, after, { day: '2026-12-30', by: 180 })).toEqual(
		time('2026-12-30T01:00+01:00', '2026-12-30T05:00+01:00')
	);
});

test('a click takes the half hour under it for one hour, and a drag its quarters', () => {
	expect(freeAt(TUESDAY, 14 * HOUR + 20)).toEqual(
		time('2026-12-29T14:00+01:00', '2026-12-29T15:00+01:00')
	);
	const drawn = time('2026-12-29T14:15+01:00', '2026-12-29T15:30+01:00');
	expect(freeBetween(TUESDAY, 14 * HOUR + 20, 15 * HOUR + 20)).toEqual(drawn);
	expect(freeBetween(TUESDAY, 15 * HOUR + 20, 14 * HOUR + 20)).toEqual(drawn);
	expect(freeBetween('2026-03-29', 2 * HOUR, 3 * HOUR)).toEqual(
		time('2026-03-29T03:00+02:00', '2026-03-29T03:15+02:00')
	);
});

test('a new booking without a place starts at the next half hour of today, else at 9 AM', () => {
	const now = Date.parse('2026-12-29T14:10+01:00');
	expect(nextFree(now, TUESDAY).from).toBe(Date.parse('2026-12-29T14:30+01:00'));
	expect(nextFree(now, '2026-12-31').from).toBe(Date.parse('2026-12-31T09:00+01:00'));
	const late = Date.parse('2026-12-29T23:50+01:00');
	expect(nextFree(late, TUESDAY).from).toBe(Date.parse('2026-12-30T00:00+01:00'));
});

test('a key leads to the next quarter of an hour, over the hour that the clock skips too', () => {
	const at = (from: string) => time(from, from);
	const steps = (from: string, by: 1 | -1) => shifted(at(from), by).from;
	expect(steps('2026-12-29T10:05+01:00', 1)).toBe(Date.parse('2026-12-29T10:15+01:00'));
	expect(steps('2026-12-29T10:05+01:00', -1)).toBe(Date.parse('2026-12-29T10:00+01:00'));
	expect(steps('2026-12-29T00:00+01:00', -1)).toBe(Date.parse('2026-12-28T23:45+01:00'));
	expect(steps('2026-03-29T01:45+01:00', 1)).toBe(Date.parse('2026-03-29T03:00+02:00'));
	expect(steps('2026-03-29T03:00+02:00', -1)).toBe(Date.parse('2026-03-29T01:45+01:00'));
});

test('a key extends a booking by a quarter of an hour and shortens it to one at least', () => {
	const night = time('2026-03-29T01:00+01:00', '2026-03-29T01:45+01:00');
	const longer = extended(night, 1);
	expect(longer).toEqual({ ...night, to: Date.parse('2026-03-29T03:00+02:00') });
	expect(extended(longer, -1)).toEqual(night);
	const least = time('2026-12-29T10:00+01:00', '2026-12-29T10:15+01:00');
	expect(extended(least, -1)).toEqual(least);
	const late = time('2026-12-29T23:00+01:00', '2026-12-30T00:00+01:00');
	expect(extended(late, -1).to).toBe(Date.parse('2026-12-29T23:45+01:00'));
});

import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { daysIn, stepFrom } from './days.ts';
import { movedText, periodText, spanText, wholeSpanText } from './times.ts';

beforeAll(() => vi.stubEnv('TZ', 'Europe/Berlin'));
afterAll(() => vi.unstubAllEnvs());

const span = (from: string, to: string) => ({
	id: 'one',
	from: new Date(from).getTime(),
	to: new Date(to).getTime()
});

test.each([
	['2026-12-28T14:00', '2026-12-28T15:00', '2 – 3pm'],
	['2026-12-28T12:00', '2026-12-28T14:30', '12 – 2:30pm'],
	['2026-12-28T09:00', '2026-12-28T09:15', '9 – 9:15am'],
	['2026-12-28T11:00', '2026-12-28T12:00', '11am – 12pm'],
	['2026-12-31T20:00', '2027-01-01T01:30', '8pm – 1:30am'],
	['2026-12-28T00:00', '2026-12-28T00:20', '12 – 12:20am']
])('from %s to %s reads "%s"', (from, to, words) => {
	expect(spanText(span(from, to))).toBe(words);
});

test.each([
	['2026-12-28T12:00', '2026-12-28T14:30', 'Mon, Dec 28, 12 – 2:30pm'],
	['2026-12-31T20:00', '2027-01-01T01:30', 'Thu, Dec 31, 8pm – 1:30am'],
	['2027-01-02T00:00', '2027-01-03T00:00', 'Sat, Jan 2, all day'],
	['2027-01-02T00:00', '2027-01-04T00:00', 'Sat, Jan 2 – Sun, Jan 3'],
	['2026-03-29T00:00', '2026-03-30T00:00', 'Sun, Mar 29, all day'],
	['2026-12-28T10:00', '2026-12-30T12:00', 'Mon, Dec 28, 10am – Wed, Dec 30, 12pm']
])('the whole time from %s to %s reads "%s"', (from, to, words) => {
	expect(wholeSpanText(span(from, to))).toBe(words);
});

test('a week starts on Monday and a month has each of its weeks', () => {
	expect(daysIn('week', '2027-01-03')).toEqual(daysIn('week', '2026-12-28'));
	expect(daysIn('week', '2027-01-03')[0]).toBe('2026-12-28');
	const december = daysIn('month', '2026-12-15');
	expect([december.length, december[0], december.at(-1)]).toEqual([35, '2026-11-30', '2027-01-03']);
	expect(daysIn('month', '2026-08-01')).toHaveLength(42);
	expect(daysIn('month', '2027-02-10')).toHaveLength(28);
});

test('a step goes one day, one week or one month on and stays in the month it reaches', () => {
	expect(stepFrom('day', '2026-12-31', 1)).toBe('2027-01-01');
	expect(stepFrom('week', '2026-12-31', -1)).toBe('2026-12-24');
	expect(stepFrom('month', '2027-01-31', 1)).toBe('2027-02-28');
	expect(stepFrom('month', '2027-01-31', -2)).toBe('2026-11-30');
});

test('a week in two months or two years names both', () => {
	expect(periodText(daysIn('week', '2026-12-28'))).toBe('Dec 2026 – Jan 2027');
	expect(periodText(daysIn('week', '2026-12-01'))).toBe('Nov – Dec 2026');
	expect(periodText(daysIn('week', '2026-12-15'))).toBe('December 2026');
});

test.each([
	['2026-12-31T13:00', '2026-12-31T14:30', 'Thu, 1 – 2:30pm'],
	['2026-12-31T20:00', '2027-01-01T01:30', 'Thu, 8pm – 1:30am'],
	['2027-01-02T00:00', '2027-01-03T00:00', 'Sat, Jan 2, all day'],
	['2026-12-28T10:00', '2026-12-30T12:00', 'Mon, Dec 28, 10am – Wed, Dec 30, 12pm']
])('a move to the time from %s to %s reads "%s"', (from, to, words) => {
	expect(movedText(span(from, to))).toBe(words);
});

import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { instantOf, wallAt } from './days.ts';
import { barsIn, blocksOn, linesOn, spotAfter, weekOfMonth } from './layout.ts';

beforeAll(() => vi.stubEnv('TZ', 'Europe/Berlin'));
afterAll(() => vi.unstubAllEnvs());

const booking = (from: string, to: string, id = 'one') => ({
	id,
	from: Date.parse(from),
	to: Date.parse(to)
});

const drawn = (day: string, ...bookings: ReadonlyArray<ReturnType<typeof booking>>) =>
	blocksOn(day, bookings).map(({ span, top, bottom, left, width }) => ({
		id: span.id,
		top,
		bottom,
		left: Number(left.toFixed(3)),
		width: Number(width.toFixed(3))
	}));

const at = (day: string, start: string, end: string, id = 'one') =>
	booking(`${day}T${start}+01:00`, `${day}T${end}+01:00`, id);

const MONDAY = '2026-12-28';

test('a booking stands at its time and fills the width of a free day', () => {
	expect(drawn(MONDAY, at(MONDAY, '14:00', '15:30'))).toEqual([
		{ id: 'one', top: 840, bottom: 930, left: 0, width: 1 }
	]);
	expect(drawn('2026-12-29', at(MONDAY, '14:00', '15:30'))).toEqual([]);
});

test.each([
	['2026-03-29', '2026-03-29T01:00+01:00', '2026-03-29T04:00+02:00', 60, 240],
	['2026-10-25', '2026-10-25T01:00+02:00', '2026-10-25T04:00+01:00', 60, 240],
	['2026-10-25', '2026-10-25T02:30+02:00', '2026-10-25T02:15+01:00', 150, 170],
	['2026-10-25', '2026-10-25T02:00+02:00', '2026-10-25T02:00+01:00', 120, 140]
])('on %s the time from %s to %s stands at %i to %i minutes', (day, from, to, top, bottom) => {
	expect(drawn(day, booking(from, to))).toEqual([{ id: 'one', top, bottom, left: 0, width: 1 }]);
	expect(barsIn([day], [booking(from, to)])).toEqual([]);
});

test('the same time on the wall before and after the change of the clock stands side by side', () => {
	const [summer, winter] = [
		booking('2026-10-25T02:00+02:00', '2026-10-25T02:45+02:00', 'summer'),
		booking('2026-10-25T02:00+01:00', '2026-10-25T02:45+01:00', 'winter')
	];
	expect(drawn('2026-10-25', winter, summer)).toEqual([
		{ id: 'summer', top: 120, bottom: 165, left: 0, width: 0.5 },
		{ id: 'winter', top: 120, bottom: 165, left: 0.5, width: 0.5 }
	]);
});

test.each([
	['a whole day of 23 hours', '2026-03-29T00:00+01:00', '2026-03-30T00:00+02:00'],
	['24 hours that end at 11 PM', '2026-10-25T00:00+02:00', '2026-10-25T23:00+01:00'],
	['a whole day of 24 hours', '2026-12-28T00:00+01:00', '2026-12-29T00:00+01:00']
])('%s stands above the hours of one day', (_, from, to) => {
	const { day } = wallAt(Date.parse(from));
	const days = [day, wallAt(instantOf(day) + 26 * 3_600_000).day];
	expect(blocksOn(day, [booking(from, to)])).toEqual([]);
	expect(barsIn(days, [booking(from, to)])).toMatchObject([{ first: 0, last: 0, lane: 0 }]);
});

test('23 hours without a whole day on the wall stay among the hours of both days', () => {
	const most = booking('2026-12-28T01:00+01:00', '2026-12-29T00:00+01:00');
	expect(drawn(MONDAY, most)).toEqual([{ id: 'one', top: 60, bottom: 1440, left: 0, width: 1 }]);
	expect(drawn('2026-12-29', most)).toEqual([]);
});

test('a booking over midnight stands in both days and names the day once', () => {
	const party = booking('2026-12-31T20:00+01:00', '2027-01-01T01:30+01:00');
	expect(blocksOn('2026-12-31', [party])).toMatchObject([{ top: 1200, bottom: 1440, cut: 'end' }]);
	expect(blocksOn('2027-01-01', [party])).toMatchObject([{ top: 0, bottom: 90, cut: 'start' }]);
	expect(linesOn('2026-12-31', [party])).toEqual([party]);
	expect(linesOn('2027-01-01', [party])).toEqual([]);
});

test('a booking of a few minutes is 20 minutes high, at the end of the day too', () => {
	expect(drawn(MONDAY, at(MONDAY, '09:00', '09:05'))).toMatchObject([{ top: 540, bottom: 560 }]);
	const late = booking('2026-12-28T23:55+01:00', '2026-12-29T00:05+01:00');
	expect(drawn(MONDAY, late)).toMatchObject([{ top: 1420, bottom: 1440 }]);
	expect(drawn('2026-12-29', late)).toMatchObject([{ top: 0, bottom: 20 }]);
});

test('three bookings at the same time share the day in equal parts, and the two after them in halves', () => {
	const three = ['a', 'b', 'c'].map((id) => at(MONDAY, '10:00', '11:00', id));
	expect(drawn(MONDAY, ...three)).toEqual([
		{ id: 'a', top: 600, bottom: 660, left: 0, width: 0.333 },
		{ id: 'b', top: 600, bottom: 660, left: 0.333, width: 0.333 },
		{ id: 'c', top: 600, bottom: 660, left: 0.667, width: 0.333 }
	]);
	const two = ['d', 'e'].map((id) => at(MONDAY, '11:00', '12:00', id));
	expect(drawn(MONDAY, ...three, ...two).slice(3)).toMatchObject([
		{ id: 'd', left: 0, width: 0.5 },
		{ id: 'e', left: 0.5, width: 0.5 }
	]);
});

test('a booking that starts half an hour later covers the wider one before it', () => {
	const long = at(MONDAY, '09:30', '11:00', 'long');
	expect(drawn(MONDAY, long, at(MONDAY, '10:00', '12:00', 'later'))).toMatchObject([
		{ id: 'long', left: 0, width: 0.85 },
		{ id: 'later', left: 0.5, width: 0.5 }
	]);
	expect(drawn(MONDAY, long, at(MONDAY, '09:45', '12:00', 'soon'))).toMatchObject([
		{ id: 'long', left: 0, width: 0.5 },
		{ id: 'soon', left: 0.5, width: 0.5 }
	]);
});

test('a booking takes the place that an earlier one left', () => {
	expect(
		drawn(
			MONDAY,
			at(MONDAY, '09:00', '12:00', 'long'),
			at(MONDAY, '09:00', '10:00', 'first'),
			at(MONDAY, '10:00', '11:00', 'second'),
			at(MONDAY, '12:00', '13:00', 'after')
		)
	).toMatchObject([
		{ id: 'long', left: 0, width: 0.5 },
		{ id: 'first', left: 0.5, width: 0.5 },
		{ id: 'second', left: 0.5, width: 0.5 },
		{ id: 'after', left: 0, width: 1 }
	]);
});

test('whole days that meet stand in rows, and one from the week before starts at its edge', () => {
	const days = ['2026-12-28', '2026-12-29', '2026-12-30'];
	const over = (first: string, last: string, id: string) =>
		booking(`${first}T00:00+01:00`, `${last}T00:00+01:00`, id);
	expect(
		barsIn(days, [
			over('2026-12-30', '2027-01-05', 'last'),
			over('2026-12-29', '2026-12-31', 'middle'),
			over('2026-12-20', '2026-12-30', 'first'),
			over('2026-12-20', '2026-12-28', 'past')
		]).map(({ span, first, last, lane }) => [span.id, first, last, lane])
	).toEqual([
		['first', 0, 1, 0],
		['middle', 1, 2, 1],
		['last', 2, 2, 0]
	]);
});

const WEEK = Array.from({ length: 7 }, (_, index) => `2026-12-${14 + index}`);
const lineAt = (day: string, hour: number) =>
	at(day, `${hour}:00`, `${hour}:30`, `${day.slice(8)} ${hour}`);

test('a full day of the month shows the first lines and counts the rest', () => {
	const five = [10, 11, 12, 13, 14].map((hour) => lineAt('2026-12-15', hour));
	const [, tuesday] = weekOfMonth(WEEK, five, 4).days;
	expect(tuesday?.spans.map(({ id }) => id)).toEqual(['15 10', '15 11', '15 12']);
	expect(tuesday?.more).toBe(2);
	expect(weekOfMonth(WEEK, five, 5).days[1]).toMatchObject({ more: 0, spans: five });
});

test('a booking of two days takes one line of each, and a day without room counts it', () => {
	const fair = booking('2026-12-15T00:00+01:00', '2026-12-17T00:00+01:00', 'fair');
	const three = [10, 11, 12].map((hour) => lineAt('2026-12-15', hour));
	const { bars, days } = weekOfMonth(WEEK, [fair, ...three], 3);
	expect(bars).toMatchObject([{ first: 1, last: 2, lane: 0 }]);
	expect(days[1]).toMatchObject({ reserved: 1, more: 2, spans: [{ id: '15 10' }] });
	expect(days[2]).toMatchObject({ reserved: 1, more: 0, spans: [] });
	const crowded = weekOfMonth(WEEK, [fair, ...three], 1);
	expect(crowded.bars).toEqual([]);
	expect(crowded.days.slice(1, 3).map(({ more }) => more)).toEqual([4, 1]);
});

test('each booking of a month is drawn or counted, once in its week', () => {
	const many = WEEK.flatMap((day) =>
		Array.from({ length: 43 }, (_, index) => ({ ...lineAt(day, 10), id: `${day} ${index}` }))
	);
	const { days } = weekOfMonth(WEEK, many, 4);
	expect(days.map(({ spans, more }) => spans.length + more)).toEqual(WEEK.map(() => 43));
});

test('the arrow keys go through a day in its order and to the nearest time of the next one', () => {
	const spots = [
		{ id: 'early', column: 0, at: 540 },
		{ id: 'late', column: 0, at: 900 },
		{ id: 'noon', column: 2, at: 720 },
		{ id: 'evening', column: 2, at: 1080 }
	] as const;
	const [early, late, noon, evening] = spots;
	expect(spotAfter(spots, early, 'ArrowDown')).toBe(late);
	expect(spotAfter(spots, late, 'ArrowDown')).toBe(noon);
	expect(spotAfter(spots, noon, 'ArrowUp')).toBe(late);
	expect(spotAfter(spots, late, 'ArrowRight')).toBe(noon);
	expect(spotAfter(spots, evening, 'ArrowLeft')).toBe(late);
	expect(spotAfter(spots, early, 'ArrowRight')).toBe(noon);
	expect(spotAfter(spots, evening, 'ArrowRight')).toBeUndefined();
	expect(spotAfter(spots, early, 'ArrowUp')).toBeUndefined();
});

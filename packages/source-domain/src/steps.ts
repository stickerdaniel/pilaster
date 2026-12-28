import * as DateTime from 'effect/DateTime';
import { isPeriod, isSpan, lengthOf, type Trend } from '#repo/core/internal';

interface Moments {
	readonly from: number;
	readonly to: number;
}

const DAY = 86_400_000;
const WEEK = 7;
const MOST_DAILY = 31;
const MOST_WEEKLY = 26 * WEEK;
const MOST_DAYS = 100 * 366;
const LAST_MOMENT = 8e15;

const startOf = (at: number, zone: DateTime.TimeZone) =>
	DateTime.startOf(DateTime.makeZonedUnsafe(at, { timeZone: zone }), 'day');

const daysBetween = (first: DateTime.Zoned, last: DateTime.Zoned) =>
	Math.round(
		(DateTime.toEpochMillis(DateTime.removeTime(last)) -
			DateTime.toEpochMillis(DateTime.removeTime(first))) /
			DAY
	);

const later = (day: DateTime.Zoned, amount: Partial<DateTime.DateTime.PartsForMath>) =>
	DateTime.toEpochMillis(DateTime.startOf(DateTime.add(day, amount), 'day'));

const startsIn = (first: DateTime.Zoned, days: number, to: number) => {
	if (days <= MOST_DAILY)
		return Array.from({ length: days }, (_, day) => later(first, { days: day }));
	if (days <= MOST_WEEKLY) {
		const weeks = Math.ceil(days / WEEK);
		return Array.from({ length: weeks }, (_, week) =>
			later(first, { days: Math.max(0, days - (weeks - week) * WEEK) })
		);
	}
	const month = DateTime.startOf(first, 'month');
	const months = Array.from({ length: Math.ceil(days / 28) + 1 }, (_, index) =>
		later(month, { months: index })
	);
	return months.filter((start) => start <= to);
};

const stepsOf = ({ from, to }: Moments, zone: string): readonly Moments[] => {
	const isTooLong = to - from > MOST_DAYS * DAY || Math.max(-from, to) > LAST_MOMENT;
	if (to < from || isTooLong) return [];
	const timeZone = DateTime.zoneMakeNamedUnsafe(zone);
	const first = startOf(from, timeZone);
	const days = daysBetween(first, startOf(to, timeZone)) + 1;
	const starts = startsIn(first, days, to)
		.map((start) => Math.max(start, from))
		.filter((start, index, all) => index === 0 || start > (all[index - 1] ?? from));
	return starts.map((start, index) => ({ from: start, to: (starts[index + 1] ?? to + 1) - 1 }));
};

const spanBefore = ({ from, to }: Moments, zone: string): Moments => {
	const timeZone = DateTime.zoneMakeNamedUnsafe(zone);
	const [first, next] = [startOf(from, timeZone), startOf(to + 1, timeZone)];
	const isWhole = DateTime.toEpochMillis(first) === from && DateTime.toEpochMillis(next) === to + 1;
	const start = isWhole
		? later(first, { days: -daysBetween(first, next) })
		: from - (to + 1 - from);
	return { from: start, to: from - 1 };
};

const momentsIn = (value: unknown, now: number): Moments | undefined => {
	if (isPeriod(value)) return { from: now - lengthOf(value) + 1, to: now };
	if (!isSpan(value)) return undefined;
	const { from, to } = value;
	return from === undefined || to === undefined ? undefined : { from, to };
};

export interface TrendSteps {
	readonly by: string;
	readonly steps: readonly Moments[];
	readonly before: Moments | null;
}

export const trendOf = (
	{ by, zone }: Trend,
	[value, ...others]: readonly unknown[],
	now: number
): TrendSteps => {
	const span = others.length === 0 ? momentsIn(value, now) : undefined;
	const steps = span ? stepsOf(span, zone) : [];
	return { by, steps, before: span && steps.length > 0 ? spanBefore(span, zone) : null };
};

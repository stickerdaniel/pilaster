import { coversDay, lastDayOf } from './layout.ts';
import type { Time } from './moves.ts';
import { instantOf, wallAt } from './days.ts';
import { HAS_HALVES, timeFormat } from '../region.ts';

const DAY = { weekday: 'short', month: 'short', day: 'numeric' } as const;
const written = (options: Intl.DateTimeFormatOptions) => {
	const format = timeFormat({ ...options, timeZone: 'UTC' });
	return (day: string) => format(Date.parse(`${day}T00:00:00Z`));
};

export const weekdayOn = written({ weekday: 'short' });
export const dayOn = written(DAY);
export const longDayOn = written({ ...DAY, year: 'numeric' });
export const spokenDayOn = written({ weekday: 'long', month: 'long', day: 'numeric' });
export const monthOn = written({ month: 'long', year: 'numeric' });
export const shortMonthOn = written({ month: 'short' });

export const headOn = (day: string) => ({
	weekday: weekdayOn(day),
	date: String(Number(day.slice(8))),
	label: spokenDayOn(day)
});

const halfOf = (minute: number) => (!HAS_HALVES ? '' : minute < 720 ? 'am' : 'pm');
const twoDigits = (value: number) => String(value).padStart(2, '0');

const clock = (minute: number) => {
	const [hour, rest] = [Math.floor(minute / 60), minute % 60];
	if (!HAS_HALVES) return `${twoDigits(hour)}:${twoDigits(rest)}`;
	return rest === 0 ? String(hour % 12 || 12) : `${hour % 12 || 12}:${twoDigits(rest)}`;
};

export const hourText = (hour: number) =>
	[clock(hour * 60), halfOf(hour * 60).toUpperCase()].filter(Boolean).join(' ');

export const startText = (at: number) => {
	const { minute } = wallAt(at);
	return `${clock(minute)}${halfOf(minute)}`;
};

export const spanText = ({ from, to }: Time) => {
	const [start, end] = [wallAt(from), wallAt(to)];
	const isSameHalf = start.day === end.day && halfOf(start.minute) === halfOf(end.minute);
	return `${clock(start.minute)}${isSameHalf ? '' : halfOf(start.minute)} – ${startText(to)}`;
};

const isMidnight = (at: number) => instantOf(wallAt(at).day) === at;

const isWholeDays = (span: Time) => isMidnight(span.from) && isMidnight(span.to) && coversDay(span);

export const wholeSpanText = (span: Time) => {
	const [first, last] = [wallAt(span.from).day, lastDayOf(span)];
	if (isWholeDays(span))
		return first === last ? `${dayOn(first)}, all day` : `${dayOn(first)} – ${dayOn(last)}`;
	if (first === last || !coversDay(span)) return `${dayOn(first)}, ${spanText(span)}`;
	return `${dayOn(first)}, ${startText(span.from)} – ${dayOn(last)}, ${startText(span.to)}`;
};

export const movedText = (span: Time) =>
	coversDay(span) ? wholeSpanText(span) : `${weekdayOn(wallAt(span.from).day)}, ${spanText(span)}`;

export const spokenSpan = (span: Time) => {
	const [first, last] = [wallAt(span.from).day, lastDayOf(span)];
	const days =
		first === last ? spokenDayOn(first) : `${spokenDayOn(first)} to ${spokenDayOn(last)}`;
	return `${days}, ${isWholeDays(span) ? 'all day' : spanText(span)}`;
};

export const periodText = (days: readonly string[]) => {
	const [first = '', last = ''] = [days[0], days.at(-1)];
	if (first.slice(0, 7) === last.slice(0, 7)) return monthOn(first);
	const isOneYear = first.slice(0, 4) === last.slice(0, 4);
	const start = isOneYear ? shortMonthOn(first) : `${shortMonthOn(first)} ${first.slice(0, 4)}`;
	return `${start} – ${shortMonthOn(last)} ${last.slice(0, 4)}`;
};

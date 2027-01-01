import { dayAt, midnight } from './day.ts';
import type { Named, WithToday } from './period.ts';

const DAY = 86_400_000;
const WEEK = 7;

export const daysAfter = (day: string, count: number) => dayAt(midnight(day) + count * DAY);

export const monthsAfter = (day: string, count: number) => {
	const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
	const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate();
	return dayAt(Date.UTC(year, month - 1 + count, Math.min(date, last)));
};

export const weekdayOf = (day: string) => new Date(midnight(day)).getUTCDay();

const monthsInto = (day: string, unit: number) => (Number(day.slice(5, 7)) - 1) % unit;
const monthsFrom = (unit: number) => ({
	start: (today: string) => monthsAfter(`${today.slice(0, 7)}-01`, -monthsInto(today, unit)),
	before: (today: string) => monthsAfter(today, -unit)
});

const daily = (days: number) => ({
	start: (today: string) => daysAfter(today, 1 - days),
	before: (today: string) => daysAfter(today, -days)
});

const UNITS: Readonly<
	Record<
		Exclude<Named | WithToday, 'yesterday'>,
		{ readonly start: (today: string) => string; readonly before: (today: string) => string }
	>
> = {
	today: daily(1),
	'today and the 6 days before': daily(7),
	'today and the 29 days before': daily(30),
	'today and the 89 days before': daily(90),
	'today and the 364 days before': daily(365),
	'this week': {
		start: (today) => daysAfter(today, -((weekdayOf(today) + WEEK - 1) % WEEK)),
		before: (today) => daysAfter(today, -WEEK)
	},
	'this month': monthsFrom(1),
	'this quarter': monthsFrom(3),
	'this year': monthsFrom(12)
};

export const daysDuring = (period: Named | WithToday, today: string) => {
	if (period !== 'yesterday') return { from: UNITS[period].start(today), to: today };
	const day = daysAfter(today, -1);
	return { from: day, to: day };
};

export const samePointBefore = (period: Named | WithToday, today: string) => {
	const day = UNITS[period === 'yesterday' ? 'today' : period].before(today);
	const isByMonths = ['this month', 'this quarter', 'this year'].includes(period);
	return { day, isPastItsEnd: isByMonths && day.slice(8) !== today.slice(8) };
};

import type { Named } from './period.ts';

const DAY = 86_400_000;
const WEEK = 7;

const dayAt = (at: number) => new Date(at).toISOString().slice(0, 10);

export const midnight = (day: string) => {
	const at = Date.parse(`${day}T00:00:00Z`);
	return !Number.isNaN(at) && dayAt(at) === day ? at : Number.NaN;
};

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

const UNITS: Readonly<
	Record<
		Exclude<Named, 'yesterday'>,
		{ readonly start: (today: string) => string; readonly before: (today: string) => string }
	>
> = {
	today: { start: (today) => today, before: (today) => daysAfter(today, -1) },
	'this week': {
		start: (today) => daysAfter(today, -((weekdayOf(today) + WEEK - 1) % WEEK)),
		before: (today) => daysAfter(today, -WEEK)
	},
	'this month': monthsFrom(1),
	'this quarter': monthsFrom(3),
	'this year': monthsFrom(12)
};

export const daysDuring = (period: Named, today: string) => {
	if (period !== 'yesterday') return { from: UNITS[period].start(today), to: today };
	const day = daysAfter(today, -1);
	return { from: day, to: day };
};

export const samePointBefore = (period: Named, today: string) => {
	const day = UNITS[period === 'yesterday' ? 'today' : period].before(today);
	const isByMonths = period !== 'yesterday' && period !== 'today' && period !== 'this week';
	return { day, isPastItsEnd: isByMonths && day.slice(8) !== today.slice(8) };
};

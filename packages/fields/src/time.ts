const format = (options: Intl.DateTimeFormatOptions) => {
	const formatter = new Intl.DateTimeFormat('en', options);
	return (at: number) => formatter.format(at);
};

const CLOCK = { hour: 'numeric', minute: '2-digit' } as const;
const DAY = { month: 'short', day: 'numeric' } as const;
const MINUTE = 60_000;

export const clockTime = format(CLOCK);
export const dayAndTime = format({ dateStyle: 'medium', timeStyle: 'short' });
export const fullTime = format({ weekday: 'short', ...DAY, year: 'numeric', ...CLOCK });

const thisYear = format({ ...DAY, ...CLOCK });
const day = format({ dateStyle: 'short' });
const year = format({ year: 'numeric' });

const dayOfYear = format(DAY);
const mediumDate = format({ dateStyle: 'medium' });

export const daysIn = (times: readonly number[]) =>
	times.map(new Set(times.map(year)).size > 1 ? mediumDate : dayOfYear);

const startOf = (day: string) => Date.parse(`${day}T00:00:00Z`);
const onAnyDay = (time: string) => Date.parse(`1970-01-01T${time}Z`);

const withoutZone = (instantOf: typeof startOf, options: Intl.DateTimeFormatOptions) => {
	const formatter = new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' });
	return (value: string) => {
		const at = instantOf(value);
		return Number.isNaN(at) ? value : formatter.format(at);
	};
};

export const mediumDay = withoutZone(startOf, { dateStyle: 'medium' });
export const fullDay = withoutZone(startOf, { weekday: 'short', ...DAY, year: 'numeric' });
const monthOf = withoutZone(startOf, { month: 'short' });

export const daySpan = (from: string, to = from) => {
	const [first, last] = [from, to].map((day) => [
		String(Number(day.slice(8))),
		monthOf(day),
		day.slice(0, 4)
	]) as [string[], string[]];
	const differs = first.findLastIndex((part, index) => part !== last[index]);
	const start = first.slice(0, differs + 1).join(' ');
	return [start, last.join(' ')].filter(Boolean).join(' to ');
};

export const timeOfDay = withoutZone(onAnyDay, CLOCK);

export const dayOf = (text: string) =>
	/^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(startOf(text)) ? text : undefined;

export const timeOf = (text: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : undefined);

export const isSameDay = (one: number, other: number) => day(one) === day(other);

export const pastTime = (at: number, now: number) =>
	year(at) === year(now) ? thisYear(at) : dayAndTime(at);

const UNITS = [
	['year', 365 * 24 * 60 * MINUTE],
	['month', 30 * 24 * 60 * MINUTE],
	['day', 24 * 60 * MINUTE],
	['hour', 60 * MINUTE],
	['minute', MINUTE]
] as const;

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export const timeOrDay = (at: number, now: number) =>
	isSameDay(at, now) ? clockTime(at) : dayOfYear(at);

export const timeSince = (at: number, now: number) => {
	const [unit, length] = UNITS.find(([, size]) => now - at >= size) ?? ['minute', MINUTE];
	return relative.format(-Math.floor((now - at) / length), unit);
};

export const toInput = (at: number) =>
	new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);

export const fromInput = (text: string) =>
	/^\d{4}-/.test(text) ? new Date(text).getTime() : Number.NaN;

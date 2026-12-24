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

export const timeSince = (at: number, now: number) => {
	const [unit, length] = UNITS.find(([, size]) => now - at >= size) ?? ['minute', MINUTE];
	return relative.format(-Math.floor((now - at) / length), unit);
};

export const toInput = (at: number) =>
	new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);

export const fromInput = (text: string) => new Date(text).getTime();

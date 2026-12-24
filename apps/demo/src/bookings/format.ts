const format = (options: Intl.DateTimeFormatOptions) => {
	const formatter = new Intl.DateTimeFormat('en', options);
	return (at: number) => formatter.format(at);
};

const CLOCK = { hour: 'numeric', minute: '2-digit' } as const;
const DAY = { month: 'short', day: 'numeric' } as const;

const clockTime = format(CLOCK);
export const dayAndTime = format({ dateStyle: 'medium', timeStyle: 'short' });
export const fullTime = format({ weekday: 'short', ...DAY, year: 'numeric', ...CLOCK });

const thisYear = format({ ...DAY, ...CLOCK });
const day = format({ dateStyle: 'short' });
const year = format({ year: 'numeric' });

export const pastTime = (at: number, now: number) =>
	year(at) === year(now) ? thisYear(at) : dayAndTime(at);

const unbroken = (text: string) => text.replace(/ (?=\d{1,2},|[AP]M)/g, '\u00a0');

export const momentOf = (at: number, now: number) =>
	unbroken(day(at) === day(now) ? `at ${clockTime(at)}` : `on ${pastTime(at, now)}`);

export const period = (start: number, end: number) =>
	unbroken(`${fullTime(start)} to ${day(start) === day(end) ? clockTime(end) : fullTime(end)}`);

export const changedTime = (before: number, after: number) => {
	const show = day(before) === day(after) ? clockTime : dayAndTime;
	return [show(before), show(after)] as const;
};

const MINUTE = 60_000;

export const toInput = (at: number) =>
	new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);
export const fromInput = (text: string) => new Date(text).getTime();

const UNITS = [
	['year', 365 * 24 * 60 * MINUTE],
	['month', 30 * 24 * 60 * MINUTE],
	['day', 24 * 60 * MINUTE],
	['hour', 60 * MINUTE],
	['minute', MINUTE]
] as const;

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export const ago = (at: number, now: number) => {
	const [unit, length] = UNITS.find(([, size]) => now - at >= size) ?? ['minute', MINUTE];
	return relative.format(-Math.floor((now - at) / length), unit);
};

export const initialsOf = (name: string) => {
	const words = name.trim().split(/\s+/);
	return [words[0], words.length > 1 ? words.at(-1) : undefined]
		.map((word) => Array.from(word ?? '')[0] ?? '')
		.join('')
		.toUpperCase();
};

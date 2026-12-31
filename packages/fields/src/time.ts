import { isDay, midnight } from '#repo/core/internal';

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

export const dayOfYear = format(DAY);
export const dayOn = format({ dateStyle: 'medium' });

export const daysIn = (times: readonly number[]) =>
	times.map(new Set(times.map(year)).size > 1 ? dayOn : dayOfYear);

const onAnyDay = (time: string) => Date.parse(`1970-01-01T${time}Z`);

const withoutZone = (instantOf: typeof midnight, options: Intl.DateTimeFormatOptions) => {
	const formatter = new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' });
	return (value: string) => {
		const at = instantOf(value);
		return Number.isNaN(at) ? value : formatter.format(at);
	};
};

export const mediumDay = withoutZone(midnight, { dateStyle: 'medium' });
export const fullDay = withoutZone(midnight, { weekday: 'short', ...DAY, year: 'numeric' });
const monthOf = withoutZone(midnight, { month: 'short' });

export const daySpan = (from: string, to = from) => {
	const partsOf = (day: string) => [Number(day.slice(8)), monthOf(day), day.slice(0, 4)];
	const [first, last] = [partsOf(from), partsOf(to)];
	const differs = first.findLastIndex((part, index) => part !== last[index]);
	const start = first.slice(0, differs + 1).join(' ');
	return (start && `${start} to `) + last.join(' ');
};

export const timeOfDay = withoutZone(onAnyDay, CLOCK);

export const dayOf = (text: string) => (isDay(text) ? text : undefined);

export const timeOf = (text: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : undefined);

export const isSameDay = (one: number, other: number) => day(one) === day(other);

export const pastTime = (at: number, now: number) =>
	year(at) === year(now) ? thisYear(at) : dayAndTime(at);

export const pastDay = (at: number, now: number) =>
	year(at) === year(now) ? dayOfYear(at) : dayOn(at);

const UNITS = [
	['year', 365 * 24 * 60 * MINUTE],
	['month', 30 * 24 * 60 * MINUTE],
	['day', 24 * 60 * MINUTE],
	['hour', 60 * MINUTE],
	['minute', MINUTE]
] as const;

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const CLOCKS_DIFFER = 3 * MINUTE;

export const timeOrDay = (at: number, now: number) =>
	isSameDay(at, now) ? clockTime(at) : dayOfYear(at);

export const isAhead = (at: number, now: number) => at - now > CLOCKS_DIFFER;

export const timeSince = (at: number, now: number) => {
	const age = Math.max(0, now - at);
	const [unit, length] = UNITS.find(([, size]) => age >= size) ?? ['minute', MINUTE];
	return relative.format(-Math.floor(age / length), unit);
};

export const zoneNamed = (timeZone: string) => {
	const place = timeZone.startsWith('Etc/') ? undefined : timeZone.split('/').slice(1).at(-1);
	if (place) return `${place.replaceAll('_', ' ')} time`;
	return new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'short' })
		.formatToParts()
		.find(({ type }) => type === 'timeZoneName')?.value;
};

export const zoneHere = () => zoneNamed(new Intl.DateTimeFormat('en').resolvedOptions().timeZone);

export const toInput = (at: number) =>
	new Date(at - new Date(at).getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);

export const fromInput = (text: string) =>
	isDay(text.slice(0, 10)) ? new Date(text).getTime() : Number.NaN;

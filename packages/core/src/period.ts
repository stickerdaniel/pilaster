import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { Span } from './filter.ts';

const DAY = 86_400_000;
const DAYS = {
	'last 7 days': 7,
	'last 30 days': 30,
	'last 90 days': 90,
	'last 12 months': 365
} as const;

export const Period = Schema.Literals(Struct.keys(DAYS));
export type Period = typeof Period.Type;

export const When = Schema.Literals(['upcoming', 'past', ...Period.literals]);
export type When = typeof When.Type;

const isTimeZone = (name: string) => {
	try {
		return Boolean(new Intl.DateTimeFormat('en', { timeZone: name }));
	} catch {
		return false;
	}
};

export const TimeZone = Schema.String.check(
	Schema.makeFilter((name) => isTimeZone(name) || `The server does not know the time zone ${name}.`)
);

export const isPeriod = Schema.is(Period);
export const isWhen = Schema.is(When);

export const lengthOf = (period: Period) => DAYS[period] * DAY;

export const rangeOf = (when: When | Span<number>, now: number) => {
	if (typeof when === 'object') {
		const { from, to } = when;
		return { ...(from !== undefined && { gte: from }), ...(to !== undefined && { lte: to }) };
	}
	if (isPeriod(when)) return { gt: now - lengthOf(when), lte: now };
	return when === 'past' ? { lte: now } : { gt: now };
};

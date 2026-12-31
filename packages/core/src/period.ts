import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';

const DAY = 86_400_000;
const DAYS = {
	'last 7 days': 7,
	'last 30 days': 30,
	'last 90 days': 90,
	'last 12 months': 365
} as const;

export const Recent = Schema.Literals(Struct.keys(DAYS));
export type Recent = typeof Recent.Type;

export const Named = Schema.Literals([
	'today',
	'yesterday',
	'this week',
	'this month',
	'this quarter',
	'this year'
]);
export type Named = typeof Named.Type;

export const Period = Schema.Literals([...Named.literals, ...Recent.literals]);
export type Period = typeof Period.Type;

export const When = Schema.Literals(['upcoming', 'past', ...Recent.literals]);
export type When = typeof When.Type;

export const TimeWord = Schema.Literals(['upcoming', 'past', ...Period.literals]);
export type TimeWord = typeof TimeWord.Type;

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

export const ownTimeZone = () => new Intl.DateTimeFormat('en').resolvedOptions().timeZone;

export const During = Schema.Struct({ during: Named, zone: TimeZone });
export type During = typeof During.Type;

export const isPeriod = Schema.is(Period);
export const isRecent = Schema.is(Recent);
export const isNamed = Schema.is(Named);
export const isWhen = Schema.is(When);
export const isDuring = Schema.is(During);

export const lengthOf = (period: Recent) => DAYS[period] * DAY;

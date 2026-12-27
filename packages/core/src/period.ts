import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';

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

export const isPeriod = Schema.is(Period);

export const lengthOf = (period: Period) => DAYS[period] * DAY;

export const rangeOf = (when: When, now: number) => {
	if (isPeriod(when)) return { gt: now - lengthOf(when), lte: now };
	return when === 'past' ? { lte: now } : { gt: now };
};

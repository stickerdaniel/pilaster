import * as DateTime from 'effect/DateTime';
import {
	daysAfter,
	daysDuring,
	isDuring,
	isRecent,
	isSpan,
	isWhen,
	lengthOf,
	samePointBefore,
	type During,
	type Span,
	type When
} from '#repo/core/internal';

export interface Moments {
	readonly from: number;
	readonly to: number;
}

export type Timed = When | During | Span<number>;

export const isTimed = (value: unknown): value is Timed =>
	isWhen(value) || isDuring(value) || isSpan(value);

const LAST = '23:59:59.999';

const clockIn = (zone: string, now: number) => {
	const local = DateTime.toDate(DateTime.makeZonedUnsafe(now, { timeZone: zone })).toISOString();
	return { today: local.slice(0, 10), time: local.slice(11, 23) };
};

const at = (day: string, time: string, zone: string) =>
	DateTime.toEpochMillis(
		DateTime.makeZonedUnsafe(`${day}T${time}Z`, { timeZone: zone, adjustForTimeZone: true })
	);

const momentsDuring = ({ during, zone }: During, now: number): Moments => {
	const { today } = clockIn(zone, now);
	const { from, to } = daysDuring(during, today);
	return {
		from: at(from, '00:00:00.000', zone),
		to: to === today ? now : at(daysAfter(to, 1), '00:00:00.000', zone) - 1
	};
};

export const rangeOf = (value: Timed, now: number) => {
	if (isDuring(value)) {
		const { from, to } = momentsDuring(value, now);
		return { gte: from, lte: to };
	}
	if (typeof value === 'object') {
		const { from, to } = value;
		return { ...(from !== undefined && { gte: from }), ...(to !== undefined && { lte: to }) };
	}
	if (isRecent(value)) return { gt: now - lengthOf(value), lte: now };
	return value === 'past' ? { lte: now } : { gt: now };
};

export const momentsIn = (value: unknown, now: number): Moments | undefined => {
	if (isDuring(value)) return momentsDuring(value, now);
	if (isRecent(value)) return { from: now - lengthOf(value) + 1, to: now };
	if (!isSpan(value)) return undefined;
	const { from, to } = value;
	return from === undefined || to === undefined ? undefined : { from, to };
};

export const agoOf = (values: readonly unknown[], now: number): number | undefined => {
	const [period, ...others] = values.filter((value) => isRecent(value) || isDuring(value));
	if (period === undefined || others.length > 0) return undefined;
	if (isRecent(period)) return lengthOf(period);
	const { today, time } = clockIn(period.zone, now);
	const { day, isPastItsEnd } = samePointBefore(period.during, today);
	return now - at(day, isPastItsEnd ? LAST : time, period.zone);
};

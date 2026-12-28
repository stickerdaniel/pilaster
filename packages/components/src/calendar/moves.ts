import { daysAfter, instantOf, wallAt, type Wall } from './days.ts';
import type { Span } from './layout.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WHOLE_DAY = 1440;
const STEP = 15;
export const HALF = 30;
const NEW = 60;

export type Time = Pick<Span, 'from' | 'to'>;

const placed = ({ day, minute }: Wall) => {
	const days = Math.floor(minute / WHOLE_DAY);
	return { day: daysAfter(day, days), minute: minute - days * WHOLE_DAY };
};

const daysBetween = (first: string, last: string) =>
	Math.round((Date.parse(last) - Date.parse(first)) / DAY);

export const stepped = (minute: number, by: number) => {
	if (Math.abs(by) < STEP / 2) return minute;
	return Math.round((minute + by) / STEP) * STEP;
};

const nextStep = (minute: number, by: 1 | -1) =>
	by > 0 ? (Math.floor(minute / STEP) + 1) * STEP : (Math.ceil(minute / STEP) - 1) * STEP;

export const movedTo = ({ from, to }: Time, wall: Wall): Time => {
	const [now, next] = [wallAt(from), placed(wall)];
	if (now.day === next.day && now.minute === next.minute) return { from, to };
	const start = instantOf(next.day, next.minute);
	return { from: start, to: start + (to - from) };
};

export const movedByDays = ({ from, to }: Time, days: number): Time => {
	if (days === 0) return { from, to };
	const [start, end] = [from, to].map((at) => {
		const { day, minute } = wallAt(at);
		return instantOf(daysAfter(day, days), minute);
	}) as [number, number];
	return { from: start, to: end };
};

export const endedAt = ({ from, to }: Time, wall: Wall): Time => {
	const { day, minute } = placed(wall);
	const now = wallAt(to);
	if (to > from && now.day === day && now.minute === minute) return { from, to };
	const first = instantOf(day, minute);
	const isTwice = wallAt(first + HOUR).minute === minute;
	const end = first <= from && isTwice ? first + HOUR : first;
	return { from, to: Math.max(end, from + STEP * MINUTE) };
};

export const freeAt = (day: string, minute: number): Time => {
	const from = instantOf(day, Math.floor(minute / HALF) * HALF);
	return { from, to: from + NEW * MINUTE };
};

export const freeBetween = (day: string, one: number, other: number): Time => {
	const [first, last] = [Math.min(one, other), Math.max(one, other)];
	const from = instantOf(day, Math.floor(first / STEP) * STEP);
	return endedAt({ from, to: from }, { day, minute: Math.ceil(last / STEP) * STEP });
};

export const nextFree = (now: number, day: string): Time => {
	const today = wallAt(now);
	return freeAt(day, today.day === day ? today.minute + HALF : 9 * 60);
};

export interface Grabbed {
	readonly day: string;
	readonly top: number;
	readonly bottom: number;
	readonly cut: 'start' | 'end' | undefined;
}

export const dragged = (
	time: Time,
	piece: Grabbed,
	{ day, by }: { readonly day: string; readonly by: number }
): Time => {
	const { minute, day: first } = wallAt(time.from);
	const least = piece.cut === 'start' ? STEP - piece.bottom : -piece.top;
	const most = WHOLE_DAY - STEP - piece.top;
	const next = stepped(minute, Math.min(most, Math.max(least, by)));
	return movedTo(time, { day: daysAfter(first, daysBetween(piece.day, day)), minute: next });
};

const towards = (time: Time, end: keyof Time, by: 1 | -1, next: (wall: Wall) => Time): Time => {
	const { day, minute } = wallAt(time[end]);
	let at = nextStep(minute, by);
	let found = next({ day, minute: at });
	while ((found[end] - time[end]) * by <= 0 && Math.abs(at - minute) < WHOLE_DAY) {
		at += by * STEP;
		found = next({ day, minute: at });
	}
	return found;
};

export const shifted = (time: Time, by: 1 | -1) =>
	towards(time, 'from', by, (wall) => movedTo(time, wall));

export const extended = (time: Time, by: 1 | -1) =>
	by < 0 && time.to - time.from <= STEP * MINUTE
		? time
		: towards(time, 'to', by, (wall) => endedAt(time, wall));

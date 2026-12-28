import { midnight } from '#repo/core/internal';
import { toInput } from '#repo/fields/internal';

export const DAY = 86_400_000;

const dayAt = (at: number) => new Date(at).toISOString().slice(0, 10);

export const todayOf = (now = Date.now()) => toInput(now).slice(0, 10);

export const daysAfter = (day: string, count: number) => dayAt(midnight(day) + count * DAY);

export const monthsAfter = (day: string, count: number) => {
	const [year = 0, month = 0, date = 0] = day.split('-').map(Number);
	const last = new Date(Date.UTC(year, month + count, 0)).getUTCDate();
	return dayAt(Date.UTC(year, month - 1 + count, Math.min(date, last)));
};

export const weekdayOf = (day: string) => new Date(midnight(day)).getUTCDay();

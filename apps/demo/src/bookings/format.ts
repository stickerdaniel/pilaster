import { clockTime, fullTime, isSameDay, pastTime } from '#repo/fields';

export { toInput } from '#repo/fields';

const unbroken = (text: string) => text.replace(/ (?=\d{1,2},|[AP]M)/g, '\u00a0');

export const momentOf = (at: number, now: number) =>
	unbroken(isSameDay(at, now) ? `at ${clockTime(at)}` : `on ${pastTime(at, now)}`);

export const period = (start: number, end: number) =>
	unbroken(`${fullTime(start)} to ${isSameDay(start, end) ? clockTime(end) : fullTime(end)}`);

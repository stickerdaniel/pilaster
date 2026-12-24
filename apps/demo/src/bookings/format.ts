import { clockTime, dayAndTime, fullTime, isSameDay, pastTime } from '#repo/fields';

export { fromInput, toInput } from '#repo/fields';

const unbroken = (text: string) => text.replace(/ (?=\d{1,2},|[AP]M)/g, '\u00a0');

export const momentOf = (at: number, now: number) =>
	unbroken(isSameDay(at, now) ? `at ${clockTime(at)}` : `on ${pastTime(at, now)}`);

export const period = (start: number, end: number) =>
	unbroken(`${fullTime(start)} to ${isSameDay(start, end) ? clockTime(end) : fullTime(end)}`);

export const changedTime = (before: number, after: number) => {
	const show = isSameDay(before, after) ? clockTime : dayAndTime;
	return [show(before), show(after)] as const;
};

import { daysAfter } from '#repo/components/internal';
import { fromInput, toInput } from '#repo/fields/internal';

const HOUR = 3_600_000;

export interface EnteredTimes {
	readonly start: string;
	readonly end: string;
}

export const partsOf = (draft: string) => {
	const [day = '', time = ''] = draft.split('T');
	return { day, time };
};

export const withEnd = ({ start }: Pick<EnteredTimes, 'start'>, time: string): EnteredTimes => {
	const { day, time: first } = partsOf(start);
	const isNextDay = day !== '' && time !== '' && time <= first;
	return { start, end: `${isNextDay ? daysAfter(day, 1) : day}T${time}` };
};

const lengthOf = ({ start, end }: EnteredTimes) => {
	const length = fromInput(end) - fromInput(start);
	return length > 0 ? length : undefined;
};

const lasting = (start: string, length: number | undefined) => {
	const from = fromInput(start);
	return length === undefined || Number.isNaN(from)
		? undefined
		: { start, end: toInput(from + length) };
};

export const withDay = (times: EnteredTimes, day: string): EnteredTimes => {
	const start = `${day}T${partsOf(times.start).time}`;
	return lasting(start, lengthOf(times)) ?? withEnd({ start }, partsOf(times.end).time);
};

export const withStart = (times: EnteredTimes, time: string): EnteredTimes => {
	const start = `${partsOf(times.start).day}T${time}`;
	const last = partsOf(times.end).time;
	return (
		lasting(start, lengthOf(times) ?? (last <= time ? HOUR : undefined)) ?? withEnd({ start }, last)
	);
};

import { ClippedText } from '#repo/components/internal';
import { LineInput, LockedInput, TextSkeleton } from './parts.ts';
import {
	clockTime,
	dayAndTime,
	fromInput,
	fullTime,
	isSameDay,
	toInput,
	zoneHere
} from './time.ts';
import type { FieldType } from './type.ts';

export const dateTime: FieldType<number> = {
	size: 'short',
	width: 170,
	invalid: 'Enter a date with a four-digit year.',
	skeleton: (h) => TextSkeleton(h, '75%'),
	cell: (h, { value }) => ClippedText(h, dayAndTime(value)),
	display: (h, { value }) => h.span.children(fullTime(value)),
	text: ({ value }) => fullTime(value),
	change: (before, after) => {
		const show = isSameDay(before.value, after.value) ? clockTime : dayAndTime;
		return [show(before.value), show(after.value)];
	},
	input: (h, entered) => {
		if (entered.readOnly) return LockedInput(h, entered);
		const type = 'datetime-local';
		const zone = zoneHere();
		return entered.bare
			? LineInput(h, entered, { type, ...(zone && { title: zone }) })
			: LineInput(h, { ...entered, ...(zone && { read: zone }) }, { type });
	},
	draft: toInput,
	parse: (draft) => {
		const at = fromInput(draft);
		return Number.isNaN(at) ? undefined : at;
	}
};

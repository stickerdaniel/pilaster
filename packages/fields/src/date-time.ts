import { ClippedText } from '#repo/components/internal';
import { LineInput, LockedInput, TextSkeleton } from './parts.ts';
import { clockTime, dayAndTime, fromInput, fullTime, isSameDay, toInput } from './time.ts';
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
	input: (h, entered) =>
		entered.readOnly ? LockedInput(h, entered) : LineInput(h, entered, { type: 'datetime-local' }),
	draft: toInput,
	parse: (draft) => {
		const at = fromInput(draft);
		return Number.isNaN(at) ? undefined : at;
	}
};

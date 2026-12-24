import { ClippedText } from '#repo/components';
import { LineInput, LockedInput, TextSkeleton } from './parts.ts';
import { dayAndTime, fromInput, fullTime, toInput } from './time.ts';
import type { FieldType } from './type.ts';

export const dateTime: FieldType<number> = {
	size: 'short',
	skeleton: (h) => TextSkeleton(h, '75%'),
	cell: (h, { value }) => ClippedText(h, dayAndTime(value)),
	display: (h, { value }) => h.span.children(fullTime(value)),
	text: ({ value }) => fullTime(value),
	input: (h, entered) =>
		entered.readOnly ? LockedInput(h, entered) : LineInput(h, entered, { type: 'datetime-local' }),
	draft: toInput,
	parse: (draft) => {
		const at = fromInput(draft);
		return Number.isNaN(at) ? undefined : at;
	}
};

import { ClippedText } from '#repo/components/internal';
import { LineInput, LockedInput, TextSkeleton } from './parts.ts';
import { dayOf, fullDay, mediumDay } from './time.ts';
import type { FieldType } from './type.ts';

export const date: FieldType<string> = {
	size: 'short',
	width: 130,
	skeleton: (h) => TextSkeleton(h, '75%'),
	cell: (h, { value }) => ClippedText(h, mediumDay(value)),
	display: (h, { value }) => h.span.children(fullDay(value)),
	text: ({ value }) => mediumDay(value),
	input: (h, entered) =>
		entered.readOnly ? LockedInput(h, entered) : LineInput(h, entered, { type: 'date' }),
	draft: (value) => value,
	parse: dayOf
};

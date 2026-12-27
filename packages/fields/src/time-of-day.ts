import { ClippedText } from '#repo/components/internal';
import { LineInput, LockedInput, TextSkeleton } from './parts.ts';
import { timeOf, timeOfDay } from './time.ts';
import type { FieldType } from './type.ts';

export const time: FieldType<string> = {
	size: 'short',
	width: 120,
	skeleton: (h) => TextSkeleton(h, '60%'),
	cell: (h, { value }) => ClippedText(h, timeOfDay(value)).class('tabular-nums'),
	display: (h, { value }) => h.span.class('tabular-nums').children(timeOfDay(value)),
	text: ({ value }) => timeOfDay(value),
	input: (h, entered) =>
		entered.readOnly ? LockedInput(h, entered) : LineInput(h, entered, { type: 'time' }),
	draft: (value) => value,
	parse: timeOf
};

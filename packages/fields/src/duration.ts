import { ClippedText } from '#repo/components/internal';
import type { Field } from '#repo/core/internal';
import { lengthIn, lengthText } from './length.ts';
import { LineInput, LockedInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const unitOf = ({ unit = 'minutes' }: Field) => unit;

const shown = (value: number, field: Field) => lengthText(value, unitOf(field));

export const duration: FieldType<number> = {
	size: 'short',
	width: 130,
	invalid: 'Enter a length of time such as 1 h 30 min.',
	skeleton: (h) => TextSkeleton(h, '60%'),
	cell: (h, { field, value }) => ClippedText(h, shown(value, field)).class('tabular-nums'),
	display: (h, { field, value }) => h.span.class('tabular-nums').children(shown(value, field)),
	text: ({ field, value }) => shown(value, field),
	input: (h, entered) => {
		if (entered.readOnly) return LockedInput(h, entered);
		const { draft, text } = entered;
		const read = text === '' || text === draft.trim() ? '' : `= ${text}`;
		return LineInput(h, { ...entered, read }, { type: 'text', autocomplete: 'off' });
	},
	draft: shown,
	parse: (draft, field) => lengthIn(draft, unitOf(field))
};

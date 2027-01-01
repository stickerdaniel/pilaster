import { ClippedText } from '#repo/components/internal';
import type { Field } from '#repo/core/internal';
import { LineInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const shown = (value: number, { decimals }: Field) =>
	value.toLocaleString('en', { minimumFractionDigits: decimals, maximumFractionDigits: 20 });

const digitsOf = (text: string) =>
	text
		.replace(/e.*$/i, '')
		.replace(/\D/g, '')
		.replace(/^0+|0+$/g, '');

export const number: FieldType<number> = {
	size: 'short',
	width: 120,
	align: 'end',
	skeleton: TextSkeleton,
	cell: (h, { field, value }) => ClippedText(h, shown(value, field)).class('tabular-nums'),
	display: (h, { field, value }) => h.span.class('tabular-nums').children(shown(value, field)),
	text: ({ field, value }) => shown(value, field),
	input: (h, entered) => LineInput(h, entered, { type: 'number', step: 'any' }),
	draft: String,
	parse: (draft) => {
		const value = draft.trim() === '' ? NaN : Number(draft);
		return Number.isNaN(value) || digitsOf(draft) !== digitsOf(String(value)) ? undefined : value;
	}
};

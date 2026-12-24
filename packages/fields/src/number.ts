import { ClippedText } from '#repo/components';
import { LineInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const shown = (value: number) => value.toLocaleString('en', { maximumFractionDigits: 20 });

export const number: FieldType<number> = {
	size: 'short',
	width: 120,
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, shown(value)).class('tabular-nums'),
	display: (h, { value }) => h.span.class('tabular-nums').children(shown(value)),
	text: ({ value }) => shown(value),
	input: (h, entered) => LineInput(h, entered, { type: 'number', step: 'any' }),
	draft: String,
	parse: (draft) => {
		const value = draft.trim() === '' ? NaN : Number(draft);
		return Number.isNaN(value) ? undefined : value;
	}
};

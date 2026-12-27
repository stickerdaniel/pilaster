import { ClippedText } from '#repo/components/internal';
import { LineInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

export const text: FieldType<string> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, value),
	display: (h, { value }) => h.span.children(value),
	text: ({ value }) => value,
	input: (h, entered) => LineInput(h, entered, { type: 'text' }),
	draft: (value) => value,
	parse: (draft) => draft.trim()
};

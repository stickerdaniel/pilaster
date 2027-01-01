import { Component } from 'effect/ui';
import { ClippedText, Field } from '#repo/components/internal';
import { controlOf, LineControl, LineInput, placeholderOf, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';
import { watchWords } from './word-end.ts';

const UsedWords = Component.lazy('UsedWords', async () => {
	const wordEnds = watchWords();
	const { keepCaret, UsedWords } = await import('./used-words.ts');
	await wordEnds();
	keepCaret();
	return UsedWords;
});

const LINE = { type: 'text' };

export const text: FieldType<string> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, value),
	display: (h, { value }) => h.span.children(value),
	text: ({ value }) => value,
	preload: async ({ offersUsed }) => (offersUsed ? UsedWords.preload() : undefined),
	input: (h, entered) => {
		const { field, resource, form, id, draft, readOnly, busy, autofocus, side, onChange } = entered;
		if (!field.offersUsed || readOnly) return LineInput(h, entered, LINE);
		const { options, invalid, describedBy } = controlOf(entered);
		return Field(
			h,
			options,
			UsedWords(h, {
				key: field.id,
				props: {
					id,
					resource,
					form,
					field: field.id,
					title: field.title,
					draft,
					busy,
					autofocus,
					side,
					invalid,
					describedBy,
					placeholder: placeholderOf(field, entered.placeholder)
				},
				onEmit: { Changed: ({ text }) => onChange(text) },
				fallback: () => LineControl(h, entered, { ...LINE, 'data-offers': '' })
			})
		);
	},
	draft: (value) => value,
	parse: (draft) => draft.trim()
};

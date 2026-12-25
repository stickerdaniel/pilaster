import { ClippedText, Select } from '#repo/components';
import { pluralOf, wordsOf } from '#repo/core';
import { ANY, SelectInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const itemsOf = (choices: readonly string[]) =>
	choices.map((value) => ({ value, label: wordsOf(value) }));

export const choice: FieldType<string> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, wordsOf(value)),
	display: (h, { value }) => h.span.children(wordsOf(value)),
	text: ({ value }) => wordsOf(value),
	input: (h, entered) => SelectInput(h, entered, itemsOf(entered.field.choices)),
	filter: (h, { field, value, onPick }) =>
		Select(h, {
			key: field.id,
			props: {
				label: field.title,
				items: [
					{ value: ANY, label: `All ${pluralOf(field.title.toLowerCase())}` },
					...itemsOf(field.choices)
				],
				value: value ?? ANY,
				size: 'default',
				side: 'bottom'
			},
			onEmit: { Picked: ({ value }) => onPick(value === ANY ? undefined : value) }
		}),
	draft: (value) => value,
	parse: (draft) => draft || undefined
};

import { ClippedText, Field, Select } from '#repo/components';
import { wordsOf } from '#repo/core';
import { ANY, chooseOne, controlOf, LockedInput, NONE, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const pluralOf = (title: string) =>
	title.toLowerCase().replace(/$/, /(s|x|z|ch|sh)$/i.test(title) ? 'es' : 's');

const itemsOf = (choices: readonly string[]) =>
	choices.map((value) => ({ value, label: wordsOf(value) }));

export const choice: FieldType<string> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, wordsOf(value)),
	display: (h, { value }) => h.span.children(wordsOf(value)),
	text: ({ value }) => wordsOf(value),
	input: (h, entered) => {
		const { field, id, draft, readOnly, busy, onChange } = entered;
		if (readOnly) return LockedInput(h, entered);
		const { options, invalid, describedBy } = controlOf(entered);
		return Field(
			h,
			options,
			Select(h, {
				key: field.id,
				props: {
					id,
					placeholder: chooseOne(field.title),
					items: [...(field.optional && draft !== '' ? [NONE] : []), ...itemsOf(field.choices)],
					value: draft || null,
					readonly: busy,
					invalid,
					describedBy,
					size: 'default',
					side: 'bottom'
				},
				onEmit: { Picked: ({ value }) => onChange(value) }
			})
		);
	},
	filter: (h, { field, value, onPick }) =>
		Select(h, {
			key: field.id,
			props: {
				label: field.title,
				items: [{ value: ANY, label: `All ${pluralOf(field.title)}` }, ...itemsOf(field.choices)],
				value: value ?? ANY,
				size: 'default',
				side: 'bottom'
			},
			onEmit: { Picked: ({ value }) => onPick(value === ANY ? undefined : value) }
		}),
	draft: (value) => value,
	parse: (draft) => draft || undefined
};

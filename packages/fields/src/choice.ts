import { ClippedText, Select } from '#repo/components/internal';
import { labelOf, pluralOf, type Field } from '#repo/core/internal';
import { ANY, SelectInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const itemsOf = (field: Field) =>
	field.choices.map((value) => ({ value, label: labelOf(field, value) }));

export const filterWith =
	(any: (field: Field) => string): NonNullable<FieldType<string>['filter']> =>
	(h, { field, value, onPick }) =>
		Select(h, {
			key: field.id,
			props: {
				label: field.title,
				items: [{ value: ANY, label: any(field) }, ...itemsOf(field)],
				value: value ?? ANY,
				size: 'default',
				side: 'bottom'
			},
			onEmit: { Picked: ({ value }) => onPick(value === ANY ? undefined : value) }
		});

export const choice: FieldType<string> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: (h, { field, value }) => ClippedText(h, labelOf(field, value)),
	display: (h, { field, value }) => h.span.children(labelOf(field, value)),
	text: ({ field, value }) => labelOf(field, value),
	input: (h, entered) => SelectInput(h, entered, itemsOf(entered.field)),
	filter: filterWith(({ title }) => `All ${pluralOf(title.toLowerCase())}`),
	draft: (value) => value,
	parse: (draft) => draft || undefined
};

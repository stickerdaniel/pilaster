import { ClippedText } from '#repo/components/internal';
import { labelOf, pluralOf, type Field } from '#repo/core/internal';
import { FilterSelect } from './filter-select.ts';
import { SelectInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const itemsOf = (field: Field) =>
	field.choices.map((value) => ({ value, label: labelOf(field, value) }));

export const filterWith =
	(any: (field: Field) => string): NonNullable<FieldType<string>['filter']> =>
	(h, filtered) => {
		const { field } = filtered;
		return FilterSelect(h, filtered, {
			any: any(field),
			items: itemsOf(field),
			nameOf: (values) =>
				values
					.map((value) =>
						value === null ? `No ${field.title.toLowerCase()}` : labelOf(field, value)
					)
					.join(', ')
		});
	};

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

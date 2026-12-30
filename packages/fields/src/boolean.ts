import { Checkbox, CLASHES, cn, FieldNotes } from '#repo/components/internal';
import { FilterSelect } from './filter-select.ts';
import { controlOf, SelectInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

const wordOf = (value: boolean) => (value ? 'Yes' : 'No');

const WORDS = [true, false].map((value) => ({ value: String(value), label: wordOf(value) }));

const draw: FieldType<boolean>['cell'] = (h, { value }) =>
	h.span.class(value ? '' : 'text-muted-foreground').children(wordOf(value));

export const boolean: FieldType<boolean> = {
	size: 'short',
	width: 100,
	empty: 'false',
	skeleton: (h) => TextSkeleton(h, '2rem'),
	cell: draw,
	display: draw,
	text: ({ value }) => wordOf(value),
	input: (h, entered) => {
		const { nullable, madeOnSave } = entered.field;
		if (nullable || madeOnSave) return SelectInput(h, entered, WORDS);
		const { options, invalid, describedBy } = controlOf(entered);
		const checked = entered.draft === 'true';
		return h.div
			.class(cn('flex min-w-0 flex-col', options.clash && CLASHES))
			.attr('data-slot', 'field')
			.children(
				Checkbox(h, {
					id: options.id,
					label: options.label,
					word: options.bare ? wordOf(checked) : undefined,
					checked,
					readonly: entered.readOnly || entered.busy,
					invalid,
					describedBy,
					onToggle: ({ checked }) => entered.onChange(String(checked))
				}),
				!options.bare && FieldNotes(h, options)
			);
	},
	filter: (h, filtered) =>
		FilterSelect(h, filtered, {
			any: `${filtered.field.title}: any`,
			items: [true, false].map((value) => ({
				value,
				label: `${filtered.field.title}: ${wordOf(value).toLowerCase()}`
			}))
		}),
	draft: String,
	parse: (draft) => (draft === '' ? undefined : draft === 'true')
};

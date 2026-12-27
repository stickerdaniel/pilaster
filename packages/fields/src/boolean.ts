import { Checkbox, FieldNotes, Select } from '#repo/components/internal';
import { ANY, controlOf, SelectInput, TextSkeleton } from './parts.ts';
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
		return h.div
			.class('flex min-w-0 flex-col')
			.attr('data-slot', 'field')
			.children(
				Checkbox(h, {
					id: options.id,
					label: options.label,
					checked: entered.draft === 'true',
					readonly: entered.readOnly || entered.busy,
					invalid,
					describedBy,
					onToggle: ({ checked }) => entered.onChange(String(checked))
				}),
				FieldNotes(h, options)
			);
	},
	filter: (h, { field, value, onPick }) =>
		Select(h, {
			key: field.id,
			props: {
				label: field.title,
				items: [
					{ value: ANY, label: `${field.title}: any` },
					{ value: 'true', label: `${field.title}: yes` },
					{ value: 'false', label: `${field.title}: no` }
				],
				value: value === undefined ? ANY : String(value),
				size: 'default',
				side: 'bottom'
			},
			onEmit: {
				Picked: ({ value }) => onPick(value === ANY ? undefined : value === 'true')
			}
		}),
	draft: String,
	parse: (draft) => (draft === '' ? undefined : draft === 'true')
};

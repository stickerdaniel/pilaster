import type { Html } from 'effect/ui/html';
import { Checkbox, CLASHES, cn, FieldNotes } from '#repo/components/internal';
import { FilterSelect } from './filter-select.ts';
import { controlOf, SelectInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

export const yesOrNo = (value: boolean) => (value ? 'Yes' : 'No');

const WORDS = [true, false].map((value) => ({ value: String(value), label: yesOrNo(value) }));

export const YesOrNo = <Msg>(h: Html.H<Msg>, value: boolean) =>
	h.span.class(value ? '' : 'text-muted-foreground').children(yesOrNo(value));

const draw: FieldType<boolean>['cell'] = (h, { value }) => YesOrNo(h, value);

export const boolean: FieldType<boolean> = {
	size: 'short',
	width: 100,
	empty: 'false',
	skeleton: (h) => TextSkeleton(h, '2rem'),
	cell: draw,
	display: draw,
	text: ({ value }) => yesOrNo(value),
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
					class: cn(!options.bare && invalid && 'text-destructive'),
					word: options.bare ? yesOrNo(checked) : undefined,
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
				label: `${filtered.field.title}: ${yesOrNo(value).toLowerCase()}`
			}))
		}),
	draft: String,
	parse: (draft) => (draft === '' ? undefined : draft === 'true')
};

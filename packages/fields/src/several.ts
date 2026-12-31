import type { Html } from 'effect/ui/html';
import {
	Checkbox,
	ClippedText,
	Field as FieldBox,
	labelOf as nameOf,
	MultiCombobox
} from '#repo/components/internal';
import { labelOf, type Field } from '#repo/core/internal';
import { draftOf, listIn, listType, type List } from './list.ts';
import { controlOf, LockedInput, TextSkeleton } from './parts.ts';
import type { Entered, FieldType } from './type.ts';

const MOST_CHECKBOXES = 6;

const isShort = ({ choices }: Field) => choices.length <= MOST_CHECKBOXES;

const inOrder = ({ choices }: Field, list: List) => [
	...choices.filter((value) => list.includes(value)),
	...list.filter((value) => !choices.includes(value))
];

const labelsOf = (field: Field, list: List) =>
	inOrder(field, list).map((value) => labelOf(field, value));

const Checkboxes = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, id, draft, busy, onChange } = entered;
	const { invalid, describedBy } = controlOf(entered);
	const chosen = listIn(draft);
	return h.div
		.class('-my-1 flex flex-wrap gap-x-5')
		.attrs({ role: 'group', 'aria-labelledby': nameOf(id), 'aria-describedby': describedBy })
		.children(
			field.choices.map((value, index) =>
				Checkbox(h, {
					id: index === 0 ? id : `${id}-${value}`,
					label: labelOf(field, value),
					checked: chosen.includes(value),
					readonly: busy,
					invalid,
					onToggle: ({ checked }) =>
						onChange(
							draftOf(
								field.choices.filter((each) => (each === value ? checked : chosen.includes(each)))
							)
						)
				})
			)
		);
};

export const choices: FieldType<List> = {
	...listType(labelsOf),
	skeleton: TextSkeleton,
	cell: (h, { field, value }) => ClippedText(h, labelsOf(field, value).join(', ')),
	display: (h, { field, value }) => h.span.children(labelsOf(field, value).join(', ')),
	input: (h, entered) => {
		const { field, id, draft, readOnly, busy, autofocus, onChange } = entered;
		if (readOnly) return LockedInput(h, entered);
		const { options, invalid, describedBy } = controlOf(entered);
		if (isShort(field)) return FieldBox(h, { ...options, isGroup: true }, Checkboxes(h, entered));
		const itemOf = (value: string) => ({ value, label: labelOf(field, value) });
		return FieldBox(
			h,
			options,
			MultiCombobox(h, {
				key: field.id,
				props: {
					id,
					label: field.title,
					placeholder: 'Choose...',
					empty: 'No matches.',
					items: field.choices.map(itemOf),
					chosen: listIn(draft).map(itemOf),
					filtered: false,
					readonly: busy,
					invalid,
					describedBy,
					autofocus
				},
				onEmit: {
					Opened: () => undefined,
					Typed: () => undefined,
					Left: () => undefined,
					Picked: ({ values }) =>
						onChange(draftOf(field.choices.filter((value) => values.includes(value))))
				}
			})
		);
	},
	draft: (value, field) =>
		draftOf(inOrder(field, value).filter((each) => field.choices.includes(each)))
};

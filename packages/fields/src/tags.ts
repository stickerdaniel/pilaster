import { TagPicker } from './tag-picker.ts';
import { ClippedText, Field } from '#repo/components/internal';
import { draftOf, listIn, listType, type List } from './list.ts';
import { Chips, controlOf, LockedInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

export const tags: FieldType<List> = {
	...listType((_, list) => list),
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, value.join(', ')),
	display: (h, { value }) =>
		Chips(
			h,
			value.map((tag) => ({ id: tag, name: tag }))
		),
	input: (h, entered) => {
		if (entered.readOnly) return LockedInput(h, entered);
		const { field, id, draft, resource, form, follows, busy, autofocus, onChange } = entered;
		const { options, invalid, describedBy } = controlOf(entered);
		return Field(
			h,
			options,
			TagPicker(h, {
				key: field.id,
				props: {
					id,
					resource,
					form,
					field: field.id,
					follows,
					title: field.title,
					tags: listIn(draft),
					most: field.most,
					readonly: busy,
					invalid,
					describedBy,
					autofocus
				},
				onEmit: { Picked: ({ tags }) => onChange(draftOf(tags)) }
			})
		);
	},
	draft: draftOf
};

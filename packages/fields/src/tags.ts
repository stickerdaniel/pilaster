import { TagPicker } from './tag-picker.ts';
import { ClippedText, Field } from '#repo/components/internal';
import { draftOf, listIn, listType, type List } from './list.ts';
import { controlOf, LockedInput, TextSkeleton } from './parts.ts';
import type { FieldType } from './type.ts';

export const tags: FieldType<List> = {
	...listType((_, list) => list),
	skeleton: TextSkeleton,
	cell: (h, { value }) => ClippedText(h, value.join(', ')),
	display: (h, { value }) =>
		h.ul
			.class('flex flex-wrap gap-1')
			.children(
				value.map((tag) =>
					h.li
						.key(tag)
						.class(
							'max-w-full rounded-4xl bg-secondary px-2 py-0.5 text-xs font-medium wrap-anywhere text-secondary-foreground'
						)
						.children(tag)
				)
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

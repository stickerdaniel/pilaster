import type { Html } from 'effect/ui/html';
import { Field } from '#repo/components/internal';
import { draftOf, listIn } from './list.ts';
import { controlOf, LockedInput } from './parts.ts';
import { TagPicker } from './tag-picker.ts';
import type { Entered } from './type.ts';

export const TagsInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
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
};

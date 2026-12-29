import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Field } from '#repo/components/internal';
import { adding } from './adding.ts';
import type { ReadChoices } from './choices.ts';
import { draftOf } from './list.ts';
import { controlOf, LockedInput } from './parts.ts';
import { RelationsPicker } from './relations-picker.ts';
import { entriesIn, idsIn } from './relations.ts';
import type { Entered } from './type.ts';

export const RelationsInput = <Msg>(
	h: Html.H<Msg>,
	entered: Entered<Msg>
): View.Content<Msg, ReadChoices> => {
	if (entered.readOnly) return LockedInput(h, entered);
	if (entered.adds && entered.field.creates) return adding(h, entered, RelationsInput);
	const { field, id, draft, label, languages, resource, form, busy, autofocus, onChange } = entered;
	const { options, invalid, describedBy } = controlOf(entered);
	return Field(
		h,
		options,
		RelationsPicker(h, {
			key: field.id,
			props: {
				id,
				resource,
				form,
				field: field.id,
				title: field.title,
				languages,
				chosen: entriesIn({ value: idsIn(draft), label }).map(({ id, name }) => ({
					id,
					label: name
				})),
				most: field.most,
				readonly: busy,
				invalid,
				describedBy,
				autofocus,
				...entered.offer
			},
			onEmit: { Picked: ({ ids, label }) => onChange(draftOf(ids), label) }
		})
	);
};

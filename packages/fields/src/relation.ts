import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { ClippedText, Field } from '#repo/components/internal';
import type { ReadChoices } from './choices.ts';
import { addingTo, preload } from './late.ts';
import { chooseOne, controlOf, LockedInput, TextSkeleton } from './parts.ts';
import { Picker } from './picker.ts';
import { previewed } from './previewed.ts';
import type { Entered, FieldType, Shown } from './type.ts';

const nameOf = ({ value, label }: Pick<Shown<string>, 'value' | 'label'>) => label || value;

export const NameInRow = <Msg>(h: Html.H<Msg>, shown: Shown<string>) =>
	previewed(
		ClippedText(h, nameOf(shown)).class('w-fit max-w-full data-popup-open:underline'),
		shown.target,
		shown.value
	);

export const NameOnPage = <Msg>(h: Html.H<Msg>, shown: Shown<string>) =>
	previewed(h.span.class('font-medium').children(nameOf(shown)), shown.target, shown.value);

export const RelationInput = <Msg>(
	h: Html.H<Msg>,
	entered: Entered<Msg>,
	options: { readonly avatars: boolean }
): View.Content<Msg, ReadChoices> => {
	const { field, draft, label, waitsFor, resource, form, follows, busy, autofocus, onChange } =
		entered;
	if (entered.readOnly) return LockedInput(h, entered);
	if (entered.adds && field.creates)
		return addingTo(h, entered, (h, entered) => RelationInput(h, entered, options));
	const { options: about, invalid, describedBy } = controlOf(entered);
	return Field(
		h,
		about,
		Picker(h, {
			key: field.id,
			props: {
				id: entered.id,
				resource,
				form,
				field: field.id,
				follows,
				title: field.title,
				placeholder:
					waitsFor === undefined ? chooseOne(field.title) : `${chooseOne(waitsFor)} first`,
				optional: field.optional,
				avatars: options.avatars,
				languages: entered.languages,
				value: draft,
				label: nameOf({ value: draft, label }),
				disabled: waitsFor !== undefined,
				readonly: busy,
				invalid,
				describedBy,
				autofocus,
				opens: entered.opens ?? false,
				...entered.offer
			},
			onEmit: { Picked: ({ choice }) => onChange(choice.id, choice.label) }
		})
	);
};

export const relation: FieldType<string> = {
	size: 'short',
	skeleton: TextSkeleton,
	cell: NameInRow,
	display: NameOnPage,
	text: nameOf,
	input: (h, entered) => RelationInput(h, entered, { avatars: false }),
	preload,
	draft: (value) => value,
	parse: (draft) => draft || undefined
};

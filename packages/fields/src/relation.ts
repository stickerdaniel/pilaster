import type { Html } from 'effect/ui/html';
import { ClippedText, Field } from '#repo/components/internal';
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
) => {
	const {
		field,
		draft,
		label,
		waitsFor,
		loads,
		resource,
		form,
		follows,
		busy,
		autofocus,
		onChange,
		onOpen
	} = entered;
	if (entered.readOnly) return LockedInput(h, entered);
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
				placeholder: loads
					? 'Loading...'
					: waitsFor === undefined
						? chooseOne(field.title)
						: `${chooseOne(waitsFor)} first`,
				optional: field.optional,
				avatars: options.avatars,
				languages: entered.languages,
				value: draft,
				label: nameOf({ value: draft, label }),
				disabled: waitsFor !== undefined && draft === '',
				readonly: busy,
				invalid,
				describedBy,
				autofocus,
				opens: entered.opens ?? false,
				side: entered.side,
				offer: entered.offer,
				because: field.because
			},
			onEmit: {
				Opened: () => onOpen?.(),
				Picked: ({ choice }) => onChange(choice.id, choice.label)
			}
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
	draft: (value) => value,
	parse: (draft) => draft || undefined
};

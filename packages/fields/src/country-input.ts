import type { Html } from 'effect/ui/html';
import { Combobox, Field } from '#repo/components/internal';
import { countriesIn } from '#repo/core/internal';
import { nameOf } from './country.ts';
import { pageLanguage } from './page-language.ts';
import { controlOf, LockedInput, NONE } from './parts.ts';
import type { Entered } from './type.ts';

const itemsIn = (language: string) =>
	countriesIn(language)
		.map(({ code, name }) => ({ value: code, label: name }))
		.sort((one, other) => one.label.localeCompare(other.label, language));

export const CountryInput = <Msg>(h: Html.H<Msg>, entered: Entered<Msg>) => {
	const { field, id, draft, readOnly, busy, autofocus, onChange } = entered;
	if (readOnly) return LockedInput(h, entered);
	const { options, invalid, describedBy } = controlOf(entered);
	const chosen = draft === '' ? null : { value: draft, label: nameOf(draft) };
	return Field(
		h,
		options,
		Combobox(h, {
			key: 'countries',
			props: {
				id,
				label: field.title,
				placeholder: 'Choose a country',
				empty: 'No matches.',
				items: [...(field.optional && chosen ? [NONE] : []), ...itemsIn(pageLanguage())],
				chosen,
				filtered: false,
				searchable: true,
				disabled: false,
				readonly: busy,
				invalid,
				describedBy,
				autofocus
			},
			onEmit: { Typed: () => undefined, Picked: ({ value }) => onChange(value) }
		})
	);
};

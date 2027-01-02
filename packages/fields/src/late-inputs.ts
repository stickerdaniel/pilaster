import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';
import { TakeFocus } from './stand-in.ts';

export { CodeInput as code } from './code-input.ts';
export { CountryInput as country } from './country-input.ts';
export { EntriesInput as entries } from './entries-input.ts';
export { LockedInput as address } from './parts.ts';
export { MoneyInput as money } from './money-input.ts';
export { RelationsInput as relations } from './relations-picker.ts';
export { SecretInput as secret } from './secret-input.ts';
export { ChoicesInput as choices } from './several-input.ts';
export { SlugInput as slug } from './slug-input.ts';
export { TagsInput as tags } from './tag-picker.ts';
export { EmailInput as email, UrlInput as url } from './address-input.ts';

export const LateInput = Html.component({
	name: 'LateInput',
	props: Schema.Struct({ id: Schema.String }),
	slots: ['input'],
	model: Schema.Null,
	message: Schema.Never,
	restore: false
}).make({
	init: () => null,
	update: {},
	view: (h) =>
		h.div
			.class('contents')
			.onMount(TakeFocus({ id: h.props.id }))
			.children(h.slots.input)
});

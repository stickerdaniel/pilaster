import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';

export { adding } from './adding.ts';
export { CodeInput as code } from './code-input.ts';
export { CountryInput as country } from './country-input.ts';
export { EntriesInput as entries } from './entries-input.ts';
export { LockedInput as address } from './parts.ts';
export { MoneyInput as money } from './money-input.ts';
export { RelationsInput as relations } from './relations-input.ts';
export { SlugInput as slug } from './slug-input.ts';
export { EmailInput as email, UrlInput as url } from './address-input.ts';

export const LateInput = Html.component({
	name: 'LateInput',
	slots: ['input'],
	model: Schema.Null,
	message: Schema.Never,
	restore: false
}).make({
	init: () => null,
	update: {},
	view: (h) => h.slots.input
});

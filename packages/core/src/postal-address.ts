import * as Schema from 'effect/Schema';
import type { TextsWithin } from './languages.ts';
import type { Line } from './lines.ts';
import { countryIn, matches } from './texts.ts';

const LINES = [
	{
		code: 'street',
		name: 'Street and number',
		needed: true,
		searched: true,
		autofill: 'address-line1'
	},
	{ code: 'line2', name: 'Second line', needed: false, searched: true, autofill: 'address-line2' },
	{
		code: 'postalCode',
		name: 'Postal code',
		needed: false,
		searched: true,
		autofill: 'postal-code'
	},
	{ code: 'city', name: 'City', needed: true, searched: true, autofill: 'address-level2' },
	{ code: 'country', name: 'Country', needed: true, searched: false, autofill: 'country' }
] as const satisfies readonly Line[];

export type AddressLine = (typeof LINES)[number]['code'];

type Texts = { readonly [L in AddressLine]: Schema.String };

export interface AddressField extends Schema.Struct<Texts>, TextsWithin<Texts> {
	readonly Rebuild: AddressField;
}

const CountryOrNone = Schema.String.annotate({ admin: { kind: 'country' } }).check(
	matches((code) => code === '' || countryIn('en', code) !== undefined, 'Choose a country.')
);

export const Address = () =>
	Schema.Struct({
		street: Schema.String,
		line2: Schema.String,
		postalCode: Schema.String,
		city: Schema.String,
		country: CountryOrNone
	}).annotate({ admin: { kind: 'address' }, lines: LINES }) as unknown as AddressField;

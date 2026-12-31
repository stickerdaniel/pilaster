import * as Schema from 'effect/Schema';
import { CHECKED } from './checked.ts';
import { refuse } from './declare.ts';
import { withDecimals } from './field.ts';

export const matches = (isRight: (text: string) => boolean, message: string) =>
	Schema.makeFilter(isRight, { message, whenEntered: true });

export const isWebAddress = (text: string) =>
	/^https?:\/\/[^\s/]\S*$/i.test(text) && URL.canParse(text);

export const isEmailAddress = (text: string) =>
	text.length <= 254 && /^[^\s@\p{Cs}]+@[^\s@.\p{Cs}]+(\.[^\s@.\p{Cs}]+)+$/u.test(text);

const FORMER_AND_GROUPS =
	/A[CN]|BU|C[PQST]|D[DGY]|E[AUZ]|F[QX]|HV|IC|JT|MI|N[HQT]|P[CUZ]|Q[OU]|RH|SU|T[AP]|U[KN]|VD|WK|X[AB]|Y[DU]|Z[RZ]/;

const namesIn = (language: string) => {
	const names = new Intl.DisplayNames(language, { type: 'region', fallback: 'none' });
	return (code: string) =>
		/^[A-Z]{2}$/.test(code) && !FORMER_AND_GROUPS.test(code) ? names.of(code) : undefined;
};

export const countryIn = (language: string, code: string) => namesIn(language)(code);

const ALPHABET = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

export const countriesIn = (language: string) => {
	const nameOf = namesIn(language);
	return ALPHABET.flatMap((first) =>
		ALPHABET.flatMap((second) => {
			const code = first + second;
			const name = nameOf(code);
			return name === undefined ? [] : [{ code, name }];
		})
	);
};

const LETTERS: Readonly<Record<string, string>> = {
	ß: 'ss',
	æ: 'ae',
	œ: 'oe',
	ø: 'o',
	ł: 'l',
	đ: 'd'
};

export const slugOf = (text: string, most?: number) =>
	text
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[ßæœøłđ]/g, (letter) => LETTERS[letter] ?? '')
		.replace(/[\p{M}'’]/gu, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-/, '')
		.slice(0, most)
		.replace(/-$/, '');

export const Url = () =>
	Schema.String.annotate({ admin: { kind: 'url' } }).check(
		matches(isWebAddress, 'Enter an address that starts with https:// or http://.')
	);

export const Email = () =>
	Schema.String.annotate({ admin: { kind: 'email' } }).check(
		matches(isEmailAddress, 'Enter an email address, such as name@example.com.')
	);

export const Slug = ({ from }: { readonly from: string }) =>
	Schema.String.annotate({ admin: { kind: 'slug', from } }).check(
		matches(
			(text) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(text),
			'Use small letters from a to z, digits and single hyphens.'
		)
	);

export const Code = ({ language }: { readonly language: string }) =>
	Schema.String.annotate({ admin: { kind: 'code', syntax: language } });

export interface CountryField extends Schema.String {
	readonly Rebuild: CountryField;
	readonly '~admin/Country': true;
}

export const Country = () =>
	Schema.String.annotate({ admin: { kind: 'country' } }).check(
		matches((code) => countryIn('en', code) !== undefined, 'Choose a country.')
	) as unknown as CountryField;

export const Money = (currency: string) => {
	if (CHECKED && !/^[A-Z]{3}$/.test(currency))
		refuse(`${currency} is no currency. Use a code with three capital letters, such as EUR`);
	const { maximumFractionDigits: decimals = 2 } = new Intl.NumberFormat('en', {
		style: 'currency',
		currency
	}).resolvedOptions();
	return Schema.Finite.annotate({ admin: { kind: 'money', currency } }).check(
		withDecimals(decimals, { whenEntered: true })
	);
};

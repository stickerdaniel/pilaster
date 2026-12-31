import { cell, shownIn, withMark } from '#repo/core/internal';
import { countryNamed, postalOrder, toInput, type AnyBoundField } from '#repo/fields/internal';
import { valuesOf } from './kit.ts';

const NUMBERS = ['number', 'money', 'duration'];
const STORED = ['date', 'time', 'markdown'];
const FRACTION_DIGITS = 20;

export const writesComma = () => (1.5).toLocaleString().includes(',');

const digitsOf = (value: number) => {
	const text = String(value);
	return text.includes('e')
		? value.toLocaleString('en', {
				useGrouping: false,
				maximumFractionDigits: FRACTION_DIGITS
			})
		: text;
};

interface Given {
	readonly value: unknown;
	readonly label: string | undefined;
}

export type Written = Pick<AnyBoundField, 'id' | 'title' | 'kind' | 'texts' | 'text'>;

const textIn = (field: Written, given: Given): string => {
	const { value } = given;
	const { kind, texts } = field;
	if (kind === 'dateTime' && typeof value === 'number') return toInput(value).replace('T', ' ');
	if (STORED.includes(kind) && typeof value === 'string') return value;
	const languages = texts.flatMap(({ language }) => language ?? []);
	const shown = languages.length > 0 ? shownIn(languages, value) : undefined;
	const text = texts.find(({ language }) => language && language === shown?.language);
	return shown && text
		? withMark(textIn(text, { ...given, value: shown.text }), shown.mark)
		: field.text(given);
};

const linesIn = ({ kind, texts }: Written) =>
	kind === 'address'
		? postalOrder().flatMap((line) => {
				const field = texts.find(({ id }) => id.endsWith(`.${line}`));
				return field ? [{ line, field }] : [];
			})
		: [];

export const titlesIn = (field: Written): readonly string[] => {
	const lines = linesIn(field);
	return lines.length > 0
		? lines.map((line) => `${field.title}, ${line.field.title}`)
		: [field.title];
};

export const cellsIn = (field: Written, given: Given, hasComma: boolean): readonly string[] => {
	const { value } = given;
	if (NUMBERS.includes(field.kind) && typeof value === 'number') {
		const digits = digitsOf(value);
		return [`"${hasComma ? digits.replace('.', ',') : digits}"`];
	}
	const lines = linesIn(field);
	if (lines.length === 0) return [cell(textIn(field, given))];
	const held = valuesOf(Object(value));
	return lines.map(({ line }) => {
		const text = String(held[line] ?? '');
		return cell(line === 'country' && text !== '' ? countryNamed(text) : text);
	});
};

import { ClippedText } from '#repo/components/internal';
import type { Field } from '#repo/core/internal';
import { number } from './number.ts';
import { pageLanguage } from './page-language.ts';
import type { FieldType } from './type.ts';

type Amounts = Pick<Field, 'currency' | 'decimals'>;

const formatOf = (
	{ currency, decimals }: Amounts,
	options: Intl.NumberFormatOptions = {},
	language = pageLanguage()
) =>
	new Intl.NumberFormat(language, {
		...(currency !== undefined && { style: 'currency', currency }),
		minimumFractionDigits: decimals,
		maximumFractionDigits: 20,
		...options
	});

const shown = (value: number, field: Amounts) => formatOf(field).format(value);

export const signOf = (field: Amounts) => {
	const parts = formatOf(field).formatToParts(1);
	const at = parts.findIndex(({ type }) => type === 'currency');
	return {
		sign: parts[at]?.value ?? '',
		isFirst: at < parts.findIndex(({ type }) => type === 'integer')
	};
};

const plain = (text: string) =>
	text
		.normalize('NFKC')
		.replace(/\p{Cf}/gu, '')
		.toUpperCase();

const withoutSign = (text: string, field: Amounts) => {
	const names = (['symbol', 'narrowSymbol', 'code'] as const).flatMap((currencyDisplay) =>
		formatOf(field, { currencyDisplay })
			.formatToParts(1)
			.flatMap(({ type, value }) => (type === 'currency' ? [plain(value)] : []))
	);
	const [sign = ''] = names
		.filter((name) => text.includes(name))
		.sort((one, other) => other.length - one.length);
	return text.replace(sign, '').trim();
};

const markIn = (type: 'decimal' | 'group') =>
	new Intl.NumberFormat(`${pageLanguage()}-u-nu-latn`, { useGrouping: true })
		.formatToParts(1_234_567.8)
		.find((part) => part.type === type)?.value;

const pointIn = (digits: string, { decimals }: Amounts) => {
	const marks = digits.replace(/\d/g, '');
	const last = marks.at(-1) ?? '';
	if (!/[.,]/.test(last) || marks.indexOf(last) < marks.length - 1) return '';
	const mayGroup = marks.length === 1 && /^[1-9]\d{0,2}\D\d{3}$/.test(digits);
	if (!mayGroup || last === markIn('decimal')) return last;
	return decimals === 0 && last === markIn('group') ? '' : undefined;
};

const amountIn = (draft: string, field: Field) => {
	const text = withoutSign(plain(draft).replace('\u2212', '-'), field);
	const [, minus = '', digits] = /^(-?) *(\d(?:[\d.,'’ ]*\d)?)$/.exec(text) ?? [];
	const point = digits && pointIn(digits, field);
	if (digits === undefined || point === undefined) return undefined;
	const [whole = '', part = '0'] = point === '' ? [digits] : digits.split(point);
	return /^\d+$|^\d{1,3}([.,'’ ])\d{3}(\1\d{3})*$/.test(whole)
		? number.parse(`${minus}${whole.replace(/\D/g, '')}.${part}`, field)
		: undefined;
};

export const money: Pick<FieldType<number>, 'cell' | 'display' | 'text' | 'draft' | 'parse'> = {
	cell: (h, { field, value }) => ClippedText(h, shown(value, field)).class('tabular-nums'),
	display: (h, { field, value }) => h.span.class('tabular-nums').children(shown(value, field)),
	text: ({ field, value }) => shown(value, field),
	draft: (value, field) =>
		formatOf(
			{ ...field, currency: undefined },
			{ useGrouping: false },
			`${pageLanguage()}-u-nu-latn`
		).format(value),
	parse: amountIn
};

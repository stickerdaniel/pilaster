import type { AnyBoundField } from './bind.ts';
import { pageLanguage } from './page-language.ts';

type Measured = Pick<AnyBoundField, 'text' | 'unit' | 'decimals' | 'currency'>;

const LARGE = 10_000_000;
const USUAL_DECIMALS = 2;

const rounded = (value: number, { unit, decimals }: Measured) =>
	Number(value.toFixed(unit ? 0 : decimals || USUAL_DECIMALS));

const shortText = (
	value: number,
	currency: string | undefined,
	digits: Pick<Intl.NumberFormatOptions, 'maximumFractionDigits' | 'maximumSignificantDigits'>
) =>
	new Intl.NumberFormat(currency === undefined ? 'en' : pageLanguage(), {
		notation: 'compact',
		...(currency !== undefined && { style: 'currency', currency }),
		...digits
	}).format(value);

export const amountsOf = (field?: Measured) => {
	const full = (value: number) =>
		field ? field.text({ value: rounded(value, field) }) : value.toLocaleString('en');
	const isLarge = (value: number) => Math.abs(value) >= LARGE && !field?.unit;
	return {
		full,
		isLarge,
		text: (value: number) =>
			isLarge(value)
				? shortText(value, field?.currency, { maximumFractionDigits: 1 })
				: full(value),
		tick: (value: number) =>
			field?.unit ? full(value) : shortText(value, field?.currency, { maximumSignificantDigits: 2 })
	};
};
export type Amounts = ReturnType<typeof amountsOf>;

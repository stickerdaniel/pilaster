type Values = Readonly<Record<string, unknown>>;

export interface Sole {
	readonly fields: readonly string[];
	readonly exact: readonly string[];
}

const printIn = (value: unknown, isExact: boolean): string => {
	if (typeof value === 'number') return String(value);
	if (typeof value !== 'string') return '';
	return isExact ? value : value.trim().toLowerCase().normalize('NFC');
};

export const printOf = ({ fields, exact }: Sole, values: Values): string | undefined => {
	const prints = fields.toSorted().map((field) => printIn(values[field], exact.includes(field)));
	if (prints.includes('')) return undefined;
	return prints.length === 1 ? prints[0] : JSON.stringify(prints);
};

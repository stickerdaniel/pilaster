import { ClippedText } from '#repo/components/internal';
import type { AddressField, AddressLine } from '#repo/core/internal';
import { nameOf } from './country.ts';
import { postalOrder } from './postal-order.ts';
import type { FieldType } from './type.ts';

export type Lines = Partial<AddressField['Type']>;

const linesIn = (value: Lines) => {
	const textAt = (line: AddressLine) => {
		const text = value[line] ?? '';
		return line === 'country' && text !== '' ? nameOf(text) : text;
	};
	const order = postalOrder();
	const place = order.filter((line) => line === 'postalCode' || line === 'city').map(textAt);
	return order
		.filter((line) => line !== 'postalCode')
		.map((line) => (line === 'city' ? place.filter(Boolean).join(' ') : textAt(line)))
		.filter(Boolean);
};

const onOneLine = (value: Lines) => linesIn(value).join(', ');

export const address: Pick<FieldType<Lines>, 'cell' | 'display' | 'text' | 'parse'> = {
	cell: (h, { value }) => ClippedText(h, onOneLine(value)),
	display: (h, { value }) =>
		h.address
			.class('not-italic')
			.children(linesIn(value).map((line, index) => h.div.key(String(index)).children(line))),
	text: ({ value }) => onOneLine(value),
	parse: (draft) => (draft === '' ? undefined : JSON.parse(draft))
};

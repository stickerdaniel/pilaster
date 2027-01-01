import { refuse } from './declare.ts';
import { referencesIn } from './field.ts';
import type { AnyResource } from './resource.ts';

export const SAVED_VIEW = 'saved_view';
export const ADDRESS_PARTS = ['search', 'sort', 'page', 'page_size', 'cursor', SAVED_VIEW] as const;
export type AddressPart = (typeof ADDRESS_PARTS)[number];

export const COPY_OF = 'copy-of';

const takenMistake = (what: string, name: string) =>
	`The ${what} of ${name} has the name of a part of the address, so give the field another name`;

export const checkAddressNames = (
	name: string,
	{ schema, filters, create, copies }: AnyResource
) => {
	const parts: readonly string[] = ADDRESS_PARTS;
	const filter = filters.find((field) => parts.includes(field));
	if (filter) refuse(takenMistake(`filter ${filter}`, name));
	const asked = create && copies ? [...parts, COPY_OF] : parts;
	const reference = referencesIn(schema).find((field) => asked.includes(field));
	if (reference) refuse(takenMistake(`reference ${reference}`, name));
};

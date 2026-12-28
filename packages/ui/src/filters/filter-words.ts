import { narrowingIn, pluralOf } from '#repo/core/internal';
import { narrowedText, type AnyBoundField } from '#repo/fields/internal';
import type { Kit } from '../pages/kit.ts';

export type Names = Readonly<Record<string, string>>;

export const nameKey = (field: string, value: unknown) => `${field} ${String(value)}`;

export const wordsIn = (kit: Kit, field: string, values: readonly unknown[], names: Names) => {
	const drawn = kit.filter(field) ?? kit.field(field);
	return narrowedText(kit.field(field), values, (value) =>
		drawn.relation ? (names[nameKey(field, value)] ?? '') : drawn.text({ value: value as never })
	);
};

const isListed = (kit: Kit, field: string) => narrowingIn(kit.resource, field) === null;

export const anyOf = (kit: Kit, field: string) => {
	const { title, kind, relation } = kit.field(field);
	return isListed(kit, field) && (relation || kind === 'choice' || kind === 'country')
		? `All ${pluralOf(title.toLowerCase())}`
		: `${title}: any`;
};

export const selectIn = (
	kit: Kit,
	field: string,
	values: readonly unknown[]
): AnyBoundField['filter'] | undefined =>
	isListed(kit, field) && values.length < 2 && values[0] !== null
		? kit.filter(field)?.filter
		: undefined;

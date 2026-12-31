import { narrowingIn, pluralOf } from '#repo/core/internal';
import { narrowedText, type AnyBoundField } from '#repo/fields/internal';
import { capital, type Kit } from '../pages/kit.ts';

export type Names = Readonly<Record<string, string>>;
export type Chosen = Readonly<Record<string, readonly unknown[]>>;

export const nameKey = (field: string, value: unknown) => `${field} ${String(value)}`;

const wordsIn = (kit: Kit, field: string, values: readonly unknown[], names: Names) => {
	const drawn = kit.filter(field) ?? kit.field(field);
	const text: AnyBoundField['text'] = (given) => kit.field(field).text(given);
	return narrowedText({ text }, values, (value) =>
		drawn.relation ? (names[nameKey(field, value)] ?? '') : drawn.text({ value: value as never })
	);
};

const groupsOf = ({ resource }: Kit) => resource.filterGroups;

export const entryOf = (kit: Kit, field: string) =>
	Object.entries(groupsOf(kit)).find(([, fields]) => fields?.includes(field))?.[0] ?? field;

export const isGroup = (kit: Kit, entry: string) => Object.hasOwn(groupsOf(kit), entry);

export const membersOf = (kit: Kit, entry: string, fields: readonly string[]) =>
	fields.filter((field) => entryOf(kit, field) === entry);

export const titleOf = (kit: Kit, entry: string) =>
	isGroup(kit, entry) ? entry : kit.filterTitle(entry);

export const entryWords = (
	kit: Kit,
	entry: string,
	chosen: Chosen,
	names: Names
): string | undefined => {
	const given = membersOf(kit, entry, Object.keys(chosen));
	const words = given.map((field) => {
		const values = chosen[field] ?? [];
		if (!isGroup(kit, entry)) return wordsIn(kit, field, values, names);
		const title = kit.field(field).title.toLowerCase();
		const [value] = values;
		if (values.length > 1) return `${title} or not`;
		return value === null ? `${title} not set` : value ? title : `not ${title}`;
	});
	return words.length === 0
		? undefined
		: isGroup(kit, entry)
			? capital(words.join(', '))
			: words[0];
};

const isListed = (kit: Kit, field: string) => narrowingIn(kit.resource, field) === null;

export const anyOf = (kit: Kit, field: string) => {
	if (isGroup(kit, field)) return `${field}: any`;
	const { kind, relation, any } = kit.filter(field) ?? kit.field(field);
	const title = kit.filterTitle(field);
	return any !== 'title' &&
		isListed(kit, field) &&
		(relation || kind === 'choice' || kind === 'country')
		? `All ${pluralOf(title.toLowerCase())}`
		: `${title}: any`;
};

export const selectIn = (
	kit: Kit,
	field: string,
	values: readonly unknown[]
): AnyBoundField['filter'] | undefined =>
	!isGroup(kit, field) && isListed(kit, field) && values.length < 2 && values[0] !== null
		? kit.filter(field)?.filter
		: undefined;

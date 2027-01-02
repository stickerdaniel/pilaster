import { fieldOf, grouped, isInUse, keepsTimes, sectionsOn, TIMES } from '#repo/core/internal';
import { bindField, fieldTypes, type AnyBoundField } from '#repo/fields/internal';
import { ruleOf } from './late-use.ts';
import { valuesOf, type AnyFound, type Kit, type Values } from './kit.ts';

const [created, updated] = Object.entries({
	$created: TIMES.createdAt,
	$updated: TIMES.changedAt
}).map(([id, time]) => bindField<unknown>(fieldTypes, fieldOf(id, time))) as [
	AnyBoundField,
	AnyBoundField
];

export const valuesIn = ({ record, history }: AnyFound): Values => ({
	...record,
	[created.id]: history.at(-1)?.at,
	[updated.id]: history.find(({ shown }) => shown === undefined)?.at
});

export const recordFieldsOf = (kit: Kit) => {
	const { resource } = kit;
	const shown = resource.detail
		.map(kit.field)
		.filter(({ id, texts, relation }) => id !== resource.title || texts.length > 0 || relation);
	const listed = shown.filter((field) => field !== kit.badge);
	const lastIds = listed.length - listed.findLastIndex(({ as }) => as !== 'id') - 1;
	const times = keepsTimes(resource.schema)
		? Object.keys(TIMES).map(kit.field)
		: [created, updated];
	const rows = [...listed];
	rows.splice(listed.length - lastIds, 0, ...times.filter((time) => !listed.includes(time)));

	const visibleTo = (person: string, values: Values, withheld?: readonly string[]) =>
		rows.filter(({ id }) => !kit.isHidden(id, person, values, withheld));

	const { schema } = resource;
	const sections = sectionsOn(resource);
	return (person: string, record: object, withheld?: readonly string[]) => {
		const values = valuesOf(record);
		const visible = visibleTo(person, values, withheld);
		const drawn = ruleOf({ schema })?.drawnIn(schema, values, visible);
		return grouped(sections, drawn?.items ?? visible, ({ id }) => id, drawn?.says).map((group) => {
			const { section, items } = group;
			const folds = !!section && (!isInUse(section, values) || !!drawn?.says(section));
			return {
				...group,
				folds,
				used: folds ? items.filter(({ id }) => id in section.when) : items
			};
		});
	};
};
export type Group = ReturnType<ReturnType<typeof recordFieldsOf>>[number];

export const shownIn = (groups: readonly Group[]) => groups.flatMap(({ used }) => used);

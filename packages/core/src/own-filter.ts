import type * as Schema from 'effect/Schema';
import { mayHide } from './access.ts';
import { Choice } from './choice.ts';
import { holdsReferences } from './field.ts';
import type { LensAsked, Viewer } from './lens.ts';
import { ownFilterIn, type AnyResource } from './resource.ts';

export interface OwnChoice {
	readonly title: string;
	readonly where: (asked: LensAsked<never>) => object;
}

export interface OwnFilter {
	readonly kind: 'Filter';
	readonly filterName: string;
	readonly title: string;
	readonly choices: { readonly [choice in string]: OwnChoice };
}

export type OwnFilters = { readonly [name in string]?: OwnFilter };

interface Where {
	readonly AND?: readonly Where[];
	readonly OR?: readonly Where[];
	readonly NOT?: Where;
}

export const fieldsOfWhere = ({ AND = [], OR = [], NOT, ...fields }: Where): readonly string[] => [
	...Object.keys(fields),
	...[...AND, ...OR, ...(NOT ? [NOT] : [])].flatMap(fieldsOfWhere)
];

export const mayNarrow = (resource: AnyResource, person: unknown, fields: readonly string[]) => {
	const tellsMore = (field: string) => {
		const held = resource.schema.fields[field];
		return held !== undefined && holdsReferences(held);
	};
	return !fields.some(tellsMore) && !fields.some(mayHide(resource, person));
};

export const readsHidden = (resource: AnyResource, { person }: Viewer, where: object) =>
	!mayNarrow(resource, person, fieldsOfWhere(where));

export const wheresOf = (
	{ choices }: OwnFilter,
	{ person, now }: Pick<Viewer, 'person' | 'now'>,
	chosen: readonly unknown[] = Object.keys(choices)
) =>
	Object.entries(choices).flatMap(([name, { where }]) =>
		chosen.includes(name) ? [where({ person: person as never, now })] : []
	);

export const closedTo = (resource: AnyResource, viewer: Viewer) => (name: string) => {
	const own = ownFilterIn(resource, name);
	if (!own) return mayHide(resource, viewer.person)(name);
	return (
		!viewer.holds(resource.right.record) ||
		wheresOf(own, viewer).some((where) => readsHidden(resource, viewer, where))
	);
};

export const choiceOf = ({ title, choices }: OwnFilter): Schema.Constraint =>
	Choice(
		Object.fromEntries(Object.entries(choices).map(([name, { title }]) => [name, title]))
	).annotate({ title, admin: { any: 'title' } });

import type * as Schema from 'effect/Schema';
import { mayHide } from './access.ts';
import { Choice } from './choice.ts';
import { holdsReferences } from './field.ts';
import type { LensAsked, Viewer } from './lens.ts';
import { mayRead, ownFilterIn, type AnyResource } from './resource.ts';

export interface OwnChoice {
	readonly title: string;
	readonly where: (asked: LensAsked<never>) => object;
}

export interface Other {
	readonly of: () => AnyResource;
	readonly ends: () => readonly AnyResource[];
	readonly through: string;
	readonly where?: ((asked: LensAsked<never>) => object) | undefined;
}

export type Others = { readonly [name in string]: Other };

export interface OwnFilter {
	readonly kind: 'Filter';
	readonly filterName: string;
	readonly title: string;
	readonly choices: { readonly [choice in string]: OwnChoice };
	readonly has: Others;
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

export const whereOfOther = ({ where }: Other, { person, now }: Pick<Viewer, 'person' | 'now'>) =>
	where?.({ person: person as never, now }) ?? {};

const isClosed = (other: Other, viewer: Viewer) => {
	const { person, holds } = viewer;
	const asked = other.of();
	return (
		!mayRead(asked, 'list', holds) ||
		mayHide(asked, person)(other.through) ||
		!mayNarrow(asked, person, fieldsOfWhere(whereOfOther(other, viewer))) ||
		!other.ends().every(({ right }) => holds(right.record))
	);
};

export const readsHidden = (
	resource: AnyResource,
	viewer: Viewer,
	{ wheres, has }: { readonly wheres: readonly object[]; readonly has: Others }
) => {
	const fields = wheres.flatMap(fieldsOfWhere).filter((name) => !Object.hasOwn(has, name));
	return (
		!mayNarrow(resource, viewer.person, fields) ||
		Object.values(has).some((other) => isClosed(other, viewer))
	);
};

export const wheresOf = (
	{ choices }: OwnFilter,
	{ person, now }: Pick<Viewer, 'person' | 'now'>,
	chosen: readonly unknown[] = Object.keys(choices)
) =>
	Object.entries(choices).flatMap(([name, { where }]) =>
		chosen.includes(name) ? [where({ person: person as never, now })] : []
	);

export const closedTo = (resource: AnyResource, viewer: Viewer) => (name: string) => {
	if (!viewer.holds(resource.right.record)) return true;
	const own = ownFilterIn(resource, name);
	return own
		? readsHidden(resource, viewer, { wheres: wheresOf(own, viewer), has: own.has })
		: mayHide(resource, viewer.person)(name);
};

export const choiceOf = ({ title, choices }: OwnFilter): Schema.Constraint =>
	Choice(
		Object.fromEntries(Object.entries(choices).map(([name, { title }]) => [name, title]))
	).annotate({ title, admin: { any: 'title' } });

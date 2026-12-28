import { mayHide } from './access.ts';
import type { AnyAction } from './action.ts';
import { holdsReferences } from './field.ts';
import { ARCHIVED_AT, type AnyResource } from './resource.ts';
import type { Right } from './right.ts';

export interface LensAsked<Person> {
	readonly person: Person;
	readonly now: number;
}

export interface AnyLens {
	readonly kind: 'Lens';
	readonly lensId: string;
	readonly title: string;
	readonly help: string | undefined;
	readonly right: Right | undefined;
	readonly where: (asked: LensAsked<never>) => object;
	readonly list: readonly string[] | undefined;
	readonly sort: { readonly by: string; readonly descending?: boolean } | undefined;
	readonly filters: readonly string[];
	readonly actions: readonly AnyAction[] | undefined;
}

export interface Viewer {
	readonly person: unknown;
	readonly holds: (right: Right) => boolean;
	readonly now: number;
}

export interface Lensed extends AnyResource {
	readonly lens: AnyLens;
}

interface Where {
	readonly AND?: readonly Where[];
	readonly OR?: readonly Where[];
	readonly NOT?: Where;
}

export const whereOf = (lens: AnyLens, { person, now }: Pick<Viewer, 'person' | 'now'>) =>
	lens.where({ person: person as never, now });

export const fieldsOfWhere = ({ AND = [], OR = [], NOT, ...fields }: Where): readonly string[] => [
	...Object.keys(fields),
	...[...AND, ...OR, ...(NOT ? [NOT] : [])].flatMap(fieldsOfWhere)
];

export const lensOn = (resource: AnyResource, lens: AnyLens): Lensed => {
	const list = lens.list ?? resource.list;
	const by = lens.sort?.by ?? resource.sorts[0] ?? 'id';
	const isSortable = (field: string) =>
		list.includes(field) || (field === ARCHIVED_AT && lens.filters.includes('archived'));
	const others = resource.sorts.filter((field) => field !== by && isSortable(field));
	const actions = lens.actions ?? resource.actions.filter(({ on }) => on);
	return Object.assign(Object.create(resource), {
		lens,
		list,
		sorts: [by, ...others],
		filters: lens.filters,
		links: resource.links.filter(({ href }) => typeof href === 'function'),
		create: undefined,
		calendar: undefined,
		actions: actions.flatMap(
			(action) => resource.actions.find(({ actionName }) => actionName === action.actionName) ?? []
		)
	});
};

export const mayUse = (resource: AnyResource, lens: AnyLens, viewer: Viewer) => {
	const rights = [resource.right.record, ...(lens.right ? [lens.right] : [])];
	if (!rights.every(viewer.holds)) return false;
	const narrowing = fieldsOfWhere(whereOf(lens, viewer));
	const asked = [...narrowing, ...lens.filters, ...(lens.sort ? [lens.sort.by] : [])];
	const tellsMore = (field: string) => {
		const held = resource.schema.fields[field];
		return held !== undefined && holdsReferences(held);
	};
	return !narrowing.some(tellsMore) && !asked.some(mayHide(resource, viewer.person));
};

import { memoize } from 'effect/Function';
import { mayHide } from './access.ts';
import type { AnyAction } from './action.ts';
import { holdsReferences } from './field.ts';
import { isOwn, rowsOf, type OwnLens } from './own-lens.ts';
import { ARCHIVED_AT, LIST_PLACE, type AnyResource } from './resource.ts';
import type { Right } from './right.ts';

export interface LensAsked<Person> {
	readonly person: Person;
	readonly now: number;
}

export interface LensWords {
	readonly lensId: string;
	readonly title: string;
	readonly help: string | undefined;
	readonly right: Right | undefined;
	readonly list: readonly string[] | undefined;
	readonly sort: { readonly by: string; readonly descending?: boolean } | undefined;
	readonly filters: readonly string[];
	readonly actions: readonly AnyAction[] | undefined;
	readonly waits: boolean;
}

export interface NarrowedLens extends LensWords {
	readonly kind: 'Lens';
	readonly where: (asked: LensAsked<never>) => object;
}

export type AnyLens = NarrowedLens | OwnLens;

export interface Viewer {
	readonly person: unknown;
	readonly holds: (right: Right) => boolean;
	readonly now: number;
}

interface Where {
	readonly AND?: readonly Where[];
	readonly OR?: readonly Where[];
	readonly NOT?: Where;
}

export const whereOf = (lens: AnyLens, { person, now }: Pick<Viewer, 'person' | 'now'>) =>
	isOwn(lens) ? {} : lens.where({ person: person as never, now });

export const fieldsOfWhere = ({ AND = [], OR = [], NOT, ...fields }: Where): readonly string[] => [
	...Object.keys(fields),
	...[...AND, ...OR, ...(NOT ? [NOT] : [])].flatMap(fieldsOfWhere)
];

export const narrowedOf = ({ lenses }: Pick<AnyResource, 'lenses'>): readonly NarrowedLens[] =>
	lenses.filter((lens): lens is NarrowedLens => !isOwn(lens));

export const actingOn = (resource: AnyResource, lens: AnyLens): AnyResource => {
	const actions = lens.actions ?? resource.actions.filter(({ on }) => on);
	return Object.assign(Object.create(resource), {
		links: resource.links.filter(({ href }) => typeof href === 'function'),
		create: undefined,
		calendar: undefined,
		actions: actions.flatMap(
			(action) => resource.actions.find(({ actionName }) => actionName === action.actionName) ?? []
		)
	});
};

const narrowed = (resource: AnyResource, lens: NarrowedLens) => {
	const list = lens.list ?? resource.list;
	const by = lens.sort?.by ?? resource.sorts[0] ?? 'id';
	const isSortable = (field: string) =>
		list.includes(field) ||
		(field === LIST_PLACE && !lens.sort) ||
		(field === ARCHIVED_AT && lens.filters.includes('archived'));
	const others = resource.sorts.filter((field) => field !== by && isSortable(field));
	return Object.assign(actingOn(resource, lens), {
		lens,
		list,
		sorts: [by, ...others],
		filters: lens.filters
	});
};

const lensesOn = memoize((resource: AnyResource) =>
	memoize((lens: AnyLens) => (isOwn(lens) ? rowsOf(resource, lens) : narrowed(resource, lens)))
);

export const lensOn = (resource: AnyResource, lens: AnyLens) => lensesOn(resource)(lens);

export const ownListsOf = (resource: AnyResource) =>
	resource.lenses.filter(isOwn).map((lens) => lensOn(resource, lens));

export const mayNarrow = (resource: AnyResource, person: unknown, fields: readonly string[]) => {
	const tellsMore = (field: string) => {
		const held = resource.schema.fields[field];
		return held !== undefined && holdsReferences(held);
	};
	return !fields.some(tellsMore) && !fields.some(mayHide(resource, person));
};

export const mayUse = (resource: AnyResource, lens: AnyLens, viewer: Viewer) => {
	const rights = [resource.right.record, ...(lens.right ? [lens.right] : [])];
	if (!rights.every(viewer.holds)) return false;
	if (isOwn(lens)) return true;
	return (
		mayNarrow(resource, viewer.person, fieldsOfWhere(whereOf(lens, viewer))) &&
		![...lens.filters, ...(lens.sort ? [lens.sort.by] : [])].some(mayHide(resource, viewer.person))
	);
};

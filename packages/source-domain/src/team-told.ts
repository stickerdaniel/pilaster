import {
	filterableIn,
	lensOn,
	mayHide,
	mayRead,
	mayShareViews,
	mayShow,
	mayUse,
	type AnyResource,
	type SavedView,
	type TeamView,
	type Viewer,
	type ViewPlace
} from '#repo/core/internal';
import type { Reading } from './here-live.ts';
import type { SharedView } from './team.ts';

interface OpenList {
	readonly list: AnyResource;
	readonly mayShare: boolean;
}

export interface Seen {
	readonly view: SavedView;
	readonly closedFilters: readonly string[];
	readonly isWhole: boolean;
	readonly hasGoneParts: boolean;
}

export const listsFor = (readings: ReadonlyMap<string, Reading>, viewer: Viewer) => {
	const opened = new Map<string, OpenList | undefined>();
	const open = ({ resource: name, lens: lensId }: Omit<ViewPlace, 'id'>): OpenList | undefined => {
		const resource = readings.get(name)?.listed.resource();
		if (!resource || !mayRead(resource, 'list', viewer.holds)) return undefined;
		const mayShare = mayShareViews(resource, viewer.holds);
		if (lensId === undefined) return { list: resource, mayShare };
		const lens = resource.lenses.find((each) => each.lensId === lensId);
		return lens && mayUse(resource, lens, viewer)
			? { list: lensOn(resource, lens), mayShare }
			: undefined;
	};
	return (place: Omit<ViewPlace, 'id'>) => {
		const key = JSON.stringify([place.resource, place.lens]);
		if (!opened.has(key)) opened.set(key, open(place));
		return opened.get(key);
	};
};

export const seenIn = (
	list: AnyResource,
	person: unknown,
	{ id, name, resource, lens, search, filters, sort, columns }: SavedView
): Seen => {
	const [isHidden, isShown] = [mayHide(list, person), mayShow(list, person)];
	const filterable = filterableIn(list);
	const asked = Object.keys(filters);
	const closedFilters = asked.filter(isHidden);
	const openFilters = asked.filter(
		(field) => filterable.includes(field) && !closedFilters.includes(field)
	);
	const isSearched = search.trim() !== '';
	const mayBeSearched = !list.search.every(isHidden);
	const isSortHidden = sort !== null && isHidden(sort.by);
	const isSorted = sort !== null && !isSortHidden && list.sorts.includes(sort.by);
	const known = columns?.filter((column) => Object.hasOwn(list.schema.fields, column));
	const shown = known?.filter(isShown);
	return {
		view: {
			id,
			name,
			resource,
			...(lens !== undefined && { lens }),
			search: mayBeSearched ? search : '',
			filters: Object.fromEntries(openFilters.map((field) => [field, filters[field] ?? []])),
			sort: isSorted ? sort : null,
			...(shown && { columns: shown })
		},
		closedFilters,
		isWhole:
			closedFilters.length === 0 &&
			!isSortHidden &&
			shown?.length === known?.length &&
			(!isSearched || mayBeSearched || list.search.length === 0),
		hasGoneParts:
			openFilters.length + closedFilters.length < asked.length ||
			(sort !== null && !isSortHidden && !isSorted) ||
			known?.length !== columns?.length ||
			(isSearched && list.search.length === 0)
	};
};

export const toldTo = (
	{ list, mayShare }: OpenList,
	person: unknown,
	{ by, version, at, ...kept }: SharedView
): TeamView => {
	const { view, closedFilters, isWhole, hasGoneParts } = seenIn(list, person, kept);
	return {
		...view,
		version,
		savedBy: by && by.name,
		savedAt: at,
		closedFilters,
		hasGoneParts,
		mayChange: mayShare && isWhole
	};
};

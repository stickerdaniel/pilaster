import * as Effect from 'effect/Effect';
import {
	closedTo,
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
import { orLeftOut } from './pulse-part.ts';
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

type Place = Omit<ViewPlace, 'id'>;

export const sharedList = (
	readings: ReadonlyMap<string, Reading>,
	{ resource: name, lens: lensId }: Place
) => {
	const resource = readings.get(name)?.listed.resource();
	if (!resource?.sharesViews) return undefined;
	const lens = resource.lenses.find((each) => each.lensId === lensId);
	return lens || lensId === undefined ? { resource, lens } : undefined;
};

export const openList = (
	readings: ReadonlyMap<string, Reading>,
	viewer: Viewer,
	place: Place
): OpenList | undefined => {
	const shared = sharedList(readings, place);
	if (!shared) return undefined;
	const { resource, lens } = shared;
	if (!mayRead(resource, 'list', viewer.holds)) return undefined;
	if (lens && !mayUse(resource, lens, viewer)) return undefined;
	return {
		list: lens ? lensOn(resource, lens) : resource,
		mayShare: mayShareViews(resource, viewer.holds)
	};
};

export const seenIn = (
	list: AnyResource,
	viewer: Viewer,
	{ id, name, resource, lens, search, filters, sort, columns }: SavedView
): Seen => {
	const { person } = viewer;
	const [isHidden, isShown] = [mayHide(list, person), mayShow(list, person)];
	const filterable = filterableIn(list);
	const asked = Object.keys(filters);
	const closedFilters = asked.filter(closedTo(list, viewer));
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
	viewer: Viewer,
	{ by, version, at, ...kept }: SharedView
): TeamView => {
	const { view, closedFilters, isWhole, hasGoneParts } = seenIn(list, viewer, kept);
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

export const allToldTo = Effect.fnUntraced(function* (
	readings: ReadonlyMap<string, Reading>,
	viewer: Viewer,
	views: readonly SharedView[]
) {
	const lists = Map.groupBy(views, ({ resource, lens }) => JSON.stringify([resource, lens]));
	const told = yield* Effect.forEach(lists.values(), (ofList) =>
		orLeftOut(
			Effect.sync(() => {
				const open = ofList[0] && openList(readings, viewer, ofList[0]);
				return open ? ofList.map((view) => [view, toldTo(open, viewer, view)] as const) : [];
			})
		)
	);
	const byView = new Map(told.flatMap((ofList) => ofList ?? []));
	return views.flatMap((view) => byView.get(view) ?? []);
});

import type { Html } from 'effect/ui/html';
import {
	COPY_OF,
	type AnyResource,
	type Opens,
	type Waiting as Counted,
	type WhoIsHere
} from '#repo/core/internal';
import type { DashboardPage } from './dashboard.ts';
import type { StartedExport } from './exporting.ts';
import type { Desk } from './desk.ts';
import { pageFallback, recordFallback } from './fallbacks.ts';
import {
	capital,
	importTitle,
	type AnyRow,
	type Before,
	type PageEvents,
	type TypedAhead
} from './kit.ts';
import type { Navigation } from './navigation.ts';
import type { GoingRun } from './selection.ts';
import { listId, listSection } from './record-lists.ts';
import type { Kept } from './person-store.ts';
import { routeTo, spotOf, type AnyRoutes, type RouteValue } from './routes.ts';
import type { SavedChange } from './saved.ts';
import type { EndedRun, Many } from './selection.ts';

export const PAGE_ITSELF = '';
export const EDITING = 0;

export interface ListOnPage {
	readonly name: string;
	readonly resource: AnyResource;
	readonly through: string;
	readonly kept: string;
}

interface Waiting {
	readonly resource: string;
	readonly action: string;
	readonly row: typeof AnyRow.Type | null;
}

interface Shown<Msg> {
	readonly page: RouteValue;
	readonly person: string;
	readonly saved: ReadonlyArray<typeof SavedChange.Type>;
	readonly landings: Readonly<Record<string, number>>;
	readonly folded: readonly string[];
	readonly kept: Kept;
	readonly views: Kept | undefined;
	readonly listed: readonly ListOnPage[];
	readonly archived: boolean;
	readonly covered: boolean;
	readonly busy: boolean;
	readonly letters: boolean;
	readonly exporting: boolean;
	readonly numbers: readonly Counted[];
	readonly who: WhoIsHere | null;
	readonly waiting: readonly Waiting[];
	readonly endedFor: (resource: string, opener: string) => readonly EndedRun[];
	readonly availableFor: (resource: string) => object | null;
	readonly on: {
		readonly AskedForAction: (asked: {
			readonly resource: string;
			readonly action: string;
			readonly row: typeof AnyRow.Type | null;
			readonly many: Many | null;
			readonly opener: string;
		}) => Msg;
		readonly OpenedForm: (opened: {
			readonly route: RouteValue;
			readonly opener: string;
			readonly typed: TypedAhead | undefined;
		}) => Msg;
		readonly ToggledList: (toggled: { readonly list: string }) => Msg;
		readonly Chose: (chosen: Omit<Extract<PageEvents, { readonly _tag: 'Chose' }>, '_tag'>) => Msg;
		readonly SetExport: (set: { readonly exporting: StartedExport }) => Msg;
		readonly Repeated: (started: { readonly run: GoingRun }) => Msg;
		readonly ReadPage: (read: { readonly isLost: boolean }) => Msg;
		readonly Saved: (saved: {
			readonly turn: number;
			readonly change: SavedChange | null;
			readonly stays: boolean;
			readonly before: Before | undefined;
			readonly opens: Opens | undefined;
		}) => Msg;
	};
}

export const contentOf =
	({
		desks,
		routes,
		navigation,
		BoardPage
	}: {
		readonly desks: ReadonlyMap<string, Desk>;
		readonly routes: AnyRoutes;
		readonly navigation: Navigation;
		readonly BoardPage: DashboardPage;
	}) =>
	<Msg>(h: Html.H<Msg>, shown: Shown<Msg>) => {
		const { page, person, folded, kept, listed, waiting, availableFor, endedFor, on } = shown;
		const spot = spotOf(page);
		const pages = desks.get(spot?.resource ?? '')?.pages(spot?.lens);

		const about = (resource: string, opener: string) => ({
			saved: shown.saved.filter((change) => change.resource === resource),
			landings: shown.landings[opener] ?? 0,
			person
		});
		const onEmit = (resource: string, opener = PAGE_ITSELF, search: RouteValue['search'] = {}) => ({
			Asked: ({ action, row, many }: Extract<PageEvents, { readonly _tag: 'Asked' }>) =>
				on.AskedForAction({ resource, action, row, many: many ?? null, opener }),
			OpenedForm: ({ id, typed, copied }: Extract<PageEvents, { readonly _tag: 'OpenedForm' }>) =>
				on.OpenedForm({
					route:
						id === null
							? routeTo(resource, 'new', {
									search: { ...search, ...(copied !== undefined && { [COPY_OF]: copied }) }
								})
							: routeTo(resource, 'edit', { id }),
					opener,
					typed
				}),
			Chose: ({ key, choice }: Extract<PageEvents, { readonly _tag: 'Chose' }>) =>
				on.Chose({ key, choice }),
			Exported: ({ asked }: Extract<PageEvents, { readonly _tag: 'Exported' }>) =>
				on.SetExport({ exporting: { ...asked, resource, runs: true } }),
			Saved: ({ change, before, opens }: Extract<PageEvents, { readonly _tag: 'Saved' }>) =>
				on.Saved({ turn: EDITING, change, stays: true, before, opens })
		});

		const titleOf = ({ resource, through }: ListOnPage) => {
			const kit = desks.get(resource.resourceName)?.pages().kit;
			const peer = kit?.peerOf(through);
			return peer && !peer.isShared ? capital(peer.noun.other) : kit?.title;
		};
		const titles = listed.map(titleOf);

		const listsIn = (id: string) =>
			listed.flatMap(({ name, resource, through, kept }, index) => {
				const { resourceName } = resource;
				const other = desks.get(resourceName)?.pages();
				if (!other) return [];
				const { kit, RecordList, widthFor } = other;
				const isAlone = listed.filter((list) => list.resource === resource).length === 1;
				const title = titles[index] ?? kit.title;
				const isShared = titles.indexOf(title) !== titles.lastIndexOf(title);
				const whole = isAlone
					? kit.title
					: `${kit.title} (${kit.field(through).title.toLowerCase()})`;
				return [
					{
						name,
						title: isShared ? whole : title,
						needs: widthFor(person, through),
						onToggle: on.ToggledList({ list: kept }),
						rows: folded.includes(kept)
							? undefined
							: RecordList(h, {
									key: name,
									props: {
										...about(resourceName, name),
										route: page,
										kept: {},
										letters: false,
										available: availableFor(resourceName),
										ended: endedFor(resourceName, name),
										exporting: shown.exporting,
										within: { list: name, through, id, archived: shown.archived }
									},
									onEmit: onEmit(resourceName, name, { [through]: id })
								})
					}
				];
			});

		if (navigation.boardAt(page)) {
			const title = navigation.dashboardTitle(person);
			return BoardPage(h, {
				key: 'dashboard',
				props: { route: page, person, title },
				fallback: ({ _tag }) => pageFallback(h, title, _tag === 'Failure')
			});
		}
		const own = navigation.ownPageAt(page, person);
		if (own) return own.Page(h, { key: own.href, props: { person } });
		if (!pages || !spot)
			return h.p.class('p-4 text-muted-foreground lg:p-6').children('This page does not exist.');
		const props = about(spot.resource, PAGE_ITSELF);
		const key = routes.printPath(page);
		if (spot.screen === 'calendar') {
			const title = pages.kit.calendarFor(person)?.title ?? pages.kit.title;
			return pages.CalendarPage?.(h, {
				key,
				props: {
					...props,
					route: page,
					kept,
					letters: shown.letters,
					available: availableFor(spot.resource),
					busy: shown.busy
				},
				onEmit: onEmit(spot.resource),
				fallback: ({ _tag }) => pageFallback(h, title, _tag === 'Failure')
			});
		}
		if (spot.screen === 'import')
			return pages.ImportPage?.(h, {
				key,
				props: { person },
				onEmit: { Started: ({ run }) => on.Repeated({ run }) },
				fallback: ({ _tag }) => pageFallback(h, importTitle(pages.kit), _tag === 'Failure')
			});
		if (spot.id === undefined)
			return pages.ListPage(h, {
				key,
				props: {
					...props,
					route: page,
					kept,
					views: shown.views,
					letters: shown.letters,
					busy: shown.busy,
					available: availableFor(spot.resource),
					ended: endedFor(spot.resource, PAGE_ITSELF),
					exporting: shown.exporting,
					waiting: shown.numbers.filter(({ resource }) => resource === spot.resource)
				},
				onEmit: onEmit(spot.resource)
			});
		const lists = listsIn(spot.id);
		return pages.RecordPage(h, {
			key,
			props: {
				...props,
				id: spot.id,
				lists: lists.map(({ name, title }) => ({ id: listId(name), title })),
				covered: shown.covered,
				who: shown.who,
				waiting: waiting.flatMap(({ resource, action, row }) =>
					resource === spot.resource && row?.record.id === spot.id ? [action] : []
				)
			},
			onEmit: onEmit(spot.resource),
			slots: { lists: lists.map((list) => listSection(h, list)) },
			fallback: ({ _tag }) => recordFallback(h, pages.kit, _tag === 'Failure', on.ReadPage)
		});
	};

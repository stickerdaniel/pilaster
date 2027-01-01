import * as Layer from 'effect/Layer';
import { Component } from 'effect/ui';
import {
	narrowedOf,
	ownListsOf,
	printShapeLines,
	refuse,
	type AnyPanel,
	type AnyResource,
	type OwnLensIn,
	type Right,
	type SourceOf
} from '#repo/core/internal';
import { bindFields, type DrawsAll, type FieldTypes } from '#repo/fields/internal';
import { loadInList } from '../cells/late-list.ts';
import type { LogoSource } from '../logo.ts';
import { once } from '../on-demand.ts';
import { panelQueries } from '../resource/panel-queries.ts';
import { servicesOf } from '../resource/resource-queries.ts';
import { ownWaiting } from '../resource/waiting.ts';
import { SignedInApp, SignOut } from '../session/gate.ts';
import { Caller } from '../session/sessions.ts';
import { KeepSidebar } from '../shell.ts';
import { appOf, type Account } from './app.ts';
import { choicesFrom } from './choices.ts';
import { currentOf } from './current.ts';
import { dashboardOf } from './dashboard.ts';
import type { Desk, Pages } from './desk.ts';
import { findsPlaces } from './find-place.ts';
import { boardOf, entryOf, kitOf, viewerOf, type Setup } from './kit.ts';
import { lateRecordOf } from './late-record.ts';
import { listPageOf } from './list-page.ts';
import { ownPageOf } from './own-page.ts';
import { columnsIn, Keep, type Kept } from './person-store.ts';
import { KeepFolded } from './record-lists.ts';
import { loadTrends } from './row-trends.ts';
import { routesOf, routeTo, type AnyRoutes } from './routes.ts';
import { shownWhenReady } from './shown-when-ready.ts';
import type { PageViews, ResourceViews, ViewsOf } from './views.ts';

interface PagesOptions<P extends AnyPanel, T extends FieldTypes, Person, RIn> {
	readonly title: string;
	readonly logo?: LogoSource;
	readonly fieldTypes: T & DrawsAll<P, T>;
	readonly sources: Layer.Layer<
		SourceOf<P['resources'][number]['resourceName'] | OwnLensIn<P['resources'][number]>>,
		never,
		RIn
	>;
	readonly person: (id: string) => Person;
	readonly holds: (person: Person) => (right: Right) => boolean;
	readonly account: (person: Person) => Account;
	readonly footer?: string;
}

type Views<P extends AnyPanel> = [P['pages'][number]] extends [never]
	? { readonly views?: NoInfer<ViewsOf<P>> }
	: { readonly views: NoInfer<ViewsOf<P>> };

const listInPlace = (page: unknown) => ({ ListPage: page, ListAhead: page }) as Partial<Pages>;

export const pagesOf = <P extends AnyPanel, T extends FieldTypes, Person, RIn>(
	panel: P,
	{
		title,
		logo,
		fieldTypes,
		sources,
		person,
		holds,
		account,
		footer,
		views
	}: PagesOptions<P, T, Person, RIn> & Views<P>
) => {
	const routes = routesOf(panel);
	const anyRoutes = routes as unknown as AnyRoutes;
	const viewsOf = new Map(Object.entries<ResourceViews<AnyResource> | undefined>({ ...views }));
	const setup: Setup = {
		panel,
		fieldTypes,
		bound: bindFields<AnyPanel, FieldTypes>(panel, fieldTypes),
		routes: anyRoutes,
		personOf: person,
		holds: (id) => holds(person(id)),
		cellsOf: (name) => (viewsOf.get(name)?.cells ?? {}) as ReturnType<Setup['cellsOf']>,
		pagesOf: (name) => desks.get(name)?.pages()
	};
	const deskOf = (resource: AnyResource): Desk => {
		const entry = entryOf(setup, resource);
		const own = viewsOf.get(resource.resourceName);
		const pages = (): Pages => {
			const kit = kitOf(setup, entry);
			const late = lateRecordOf(kit, anyRoutes);
			return {
				kit,
				Current: currentOf(kit),
				...listPageOf(kit, anyRoutes),
				...(own?.list && listInPlace(own.list)),
				...late,
				...(own?.record && { RecordPage: own.record as unknown as Pages['RecordPage'] }),
				comeNear: async ({ hasRecord } = { hasRecord: false }) => {
					const looks = setup.bound.load(resource);
					await Promise.all([
						late.preloadForms(),
						!own?.record && !hasRecord && late.RecordPage.preload(),
						looks
					]);
				}
			};
		};
		const whole = once(pages);
		const lenses = new Map(
			entry.lenses.map((each) => [
				each.resource.lens?.lensId,
				once((): Pages => {
					const kit = kitOf(setup, each);
					return { ...whole(), kit, ...listPageOf(kit, anyRoutes) };
				})
			])
		);
		return { entry, icon: own?.icon, pages: (lens) => (lenses.get(lens) ?? whole)() };
	};
	const desks = new Map(
		panel.resources.map((resource) => [resource.resourceName, deskOf(resource)])
	);
	const columnsFor = (kept: Kept) => (resource: AnyResource) => {
		const { resourceName, list, title, subtitle = title, schema, filters } = resource;
		const lenses = narrowedOf(resource);
		const each = [resourceName, ...lenses.map(({ lensId }) => lensId)].map((name) =>
			columnsIn(kept, name)
		);
		const added = Object.keys(schema.fields).filter((id) =>
			each.some((columns) => columns[id] === true)
		);
		const shown = [
			...list,
			title,
			subtitle,
			...filters,
			...lenses.flatMap(({ list }) => list ?? [])
		];
		return [...shown, ...added].filter(setup.bound.draws(resource));
	};
	const lists = panel.resources.flatMap((resource) => [resource, ...ownListsOf(resource)]);
	const outOfMenu = new Set(
		panel.resources.flatMap(({ inMenu, resourceName }) => (inMenu ? [] : [resourceName]))
	);
	const isDeclared = (entry: string) =>
		!outOfMenu.has(entry.split('/')[0] ?? '') &&
		(entry in anyRoutes.routes || routeTo(entry, 'list')._tag in anyRoutes.routes);
	const servicesFor = (id: string, kept: Kept) =>
		Layer.mergeAll(
			findsPlaces(places).pipe(
				Layer.provideMerge(
					servicesOf(
						lists,
						async (resource, place) => {
							const isList = place === 'list';
							const edits = isList && resource.editInList.length > 0;
							await Promise.all([
								setup.bound.load(resource, isList ? columnsFor(kept)(resource) : undefined),
								edits && loadInList()
							]);
						},
						loadTrends
					)
				)
			),
			choicesFrom(setup),
			ownWaiting(panel.resources, () => viewerOf(setup, id)),
			SignOut.layer.pipe(Layer.provideMerge(panelQueries(lists, isDeclared, places))),
			KeepSidebar.layer,
			KeepFolded.layer,
			Keep.layer
		).pipe(
			Layer.provideMerge(sources as unknown as Layer.Layer<SourceOf<string>, never, RIn>),
			Layer.provideMerge(Caller.layer(id))
		);
	const boards = panel.dashboards.map((dashboard) => boardOf(setup, dashboard));
	const ownViews = views as unknown as Readonly<Record<string, PageViews>>;
	const ownPages = panel.pages.map((page) => {
		const own = ownViews?.[page.pageName];
		if (!own?.page) return refuse(`The page ${page.pageName} has no component in views of pagesOf`);
		return ownPageOf(setup, page, own);
	});
	const places = { routes: anyRoutes, desks, ownPages };
	const App = shownWhenReady(
		appOf(
			{
				title,
				logo,
				account: (id) => account(person(id)),
				footer,
				showsWhoIsHere: panel.showsWhoIsHere
			},
			anyRoutes,
			desks,
			{ boards, Page: dashboardOf(setup, boards) },
			ownPages
		)
	).pipe(
		Component.provide(({ person, kept }: typeof SignedInApp.props.Type) =>
			servicesFor(person, kept)
		)
	);
	return {
		routes,
		home: '/',
		logo,
		layer: SignedInApp.toLayer(App),
		printShapes: printShapeLines(panel, fieldTypes)
	};
};

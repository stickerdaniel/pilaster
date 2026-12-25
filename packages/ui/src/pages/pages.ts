import * as Layer from 'effect/Layer';
import { Component } from 'effect/ui';
import { printShapeLines, type AnyPanel, type AnyResource, type Right } from '#repo/core';
import { bindFields, type DrawsAll, type FieldTypes } from '#repo/fields';
import type { SourceOf } from '../resource/resource-queries.ts';
import { SignedInApp, SignOut } from '../session/gate.ts';
import { Caller } from '../session/sessions.ts';
import { KeepSidebar } from '../shell.ts';
import { appOf, type Account, type Desk } from './app.ts';
import { choicesFrom } from './choices.ts';
import { kitOf, type Setup } from './kit.ts';
import { listPageOf } from './list-page.ts';
import { recordFormOf } from './record-form.ts';
import { recordPageOf } from './record-page.ts';
import { routesOf, type AnyRoutes } from './routes.ts';
import type { ResourceViews, ViewsOf } from './views.ts';

interface PagesOptions<P extends AnyPanel, T extends FieldTypes, Person, RIn> {
	readonly title: string;
	readonly fieldTypes: T & DrawsAll<P, T>;
	readonly sources: Layer.Layer<SourceOf<P['resources'][number]['resourceName']>, never, RIn>;
	readonly person: (id: string) => Person;
	readonly holds: (person: Person) => (right: Right) => boolean;
	readonly account: (person: Person) => Account;
	readonly views?: ViewsOf<P>;
}

const listInPlace = (page: unknown) => ({ ListPage: page, ListAhead: page }) as Partial<Desk>;

export const pagesOf = <P extends AnyPanel, T extends FieldTypes, Person, RIn>(
	panel: P,
	{ title, fieldTypes, sources, person, holds, account, views }: PagesOptions<P, T, Person, RIn>
) => {
	const routes = routesOf(panel);
	const anyRoutes = routes as unknown as AnyRoutes;
	const viewsFor = (name: string) =>
		new Map(Object.entries<ResourceViews<AnyResource> | undefined>({ ...views })).get(name);
	const setup: Setup = {
		panel,
		fieldTypes,
		bound: bindFields<AnyPanel, FieldTypes>(panel, fieldTypes),
		routes: anyRoutes,
		personOf: person,
		holds: (id) => holds(person(id)),
		cellsOf: (name) => (viewsFor(name)?.cells ?? {}) as ReturnType<Setup['cellsOf']>
	};
	const desks = new Map(
		panel.resources.map((resource): [string, Desk] => {
			const kit = kitOf(setup, resource);
			const own = viewsFor(resource.resourceName);
			return [
				resource.resourceName,
				{
					kit,
					icon: own?.icon,
					...listPageOf(kit, anyRoutes),
					...(own?.list && listInPlace(own.list)),
					RecordPage: (own?.record as Desk['RecordPage'] | undefined) ?? recordPageOf(kit),
					Form: recordFormOf(kit)
				}
			];
		})
	);
	const kits = [...desks.values()].map(({ kit }) => kit);
	const reads = kits
		.map(({ queries }) => queries.layer)
		.reduce((all, layer) => Layer.merge(all, layer));
	const servicesFor = (id: string) =>
		Layer.mergeAll(reads, choicesFrom(kits), SignOut.layer, KeepSidebar.layer).pipe(
			Layer.provide(sources as unknown as Layer.Layer<SourceOf<string>, never, RIn>),
			Layer.provideMerge(Caller.layer(id))
		);
	const App = appOf({ title, account: (id) => account(person(id)) }, anyRoutes, desks).pipe(
		Component.provide(({ person }: typeof SignedInApp.props.Type) => servicesFor(person))
	);
	return {
		routes,
		home: kits[0]?.listHref ?? '/',
		layer: SignedInApp.toLayer(App),
		printShapes: printShapeLines(panel, fieldTypes)
	};
};

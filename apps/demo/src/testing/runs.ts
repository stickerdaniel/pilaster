import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import type { PanelSource } from '#repo/core/internal';
import { bindFields } from '#repo/fields/internal';
import {
	Caller,
	entryOf,
	idIn,
	kitOf,
	panelQueries,
	peopleOf,
	readAt,
	ReadPulse,
	runNewsOf,
	runRowOf,
	SignedInApp
} from '#repo/ui/internal';
import { fieldTypes } from '#repo/fields';
import { CurrentPerson, holds } from '../acting.ts';
import { DemoAdmin } from '../admin.ts';
import { AppRoute, HOME } from '../pages.ts';

const { personOf } = peopleOf(CurrentPerson);

const setup = {
	panel: DemoAdmin,
	fieldTypes,
	bound: bindFields(DemoAdmin, fieldTypes),
	routes: AppRoute,
	personOf,
	holds: (person: string) => holds(personOf(person)),
	cellsOf: () => ({})
} as unknown as Parameters<typeof kitOf>[0];

const kits = new Map(
	setup.panel.resources.map((resource) => [
		resource.resourceName,
		kitOf(setup, entryOf(setup, resource))
	])
);

const RunRow = runRowOf((resource) => kits.get(resource));
const RunNews = runNewsOf((resource) => kits.get(resource));

const PageMessage = UiSchema.TaggedEnum({
	Told: { text: Schema.String }
});

const RunsPage = Html.component({
	name: 'RunsPage',
	props: SignedInApp.props,
	model: Schema.Struct({ told: Schema.String }),
	message: PageMessage,
	queries: { pulse: { query: ReadPulse, args: () => ({ awaited: [] }) } }
}).make({
	init: () => ({ told: '' }),
	update: { Told: (_, { text }) => ({ told: text }) },
	view: (h, { told }) => {
		const { pulse } = h.queries;
		const runs = Option.getOrNull(AsyncResult.value(pulse))?.runs ?? null;
		return h.main.class('min-h-dvh bg-muted/40 p-4').children(
			RunNews(h, { props: { runs } }),
			h.ol
				.class('w-110 max-w-full overflow-hidden rounded-xl border bg-popover shadow-md')
				.children(
					(runs ?? []).map((run) =>
						RunRow(h, {
							key: run.id,
							props: {
								run,
								at: readAt(pulse),
								person: h.props.person,
								opens: run.id === 'opens',
								opening: false,
								staysSelected: run.id === 'opens',
								arrives: null
							},
							onEmit: {
								Repeated: ({ ids }) => PageMessage.Told({ text: `Again: ${ids.length}` }),
								Shown: ({ records }) =>
									PageMessage.Told({
										text: `Shown: ${records.map(({ title }) => title).join(', ')}`
									}),
								AskedForMany: ({ action, many }) =>
									PageMessage.Told({ text: `Asked: ${action} ${many.count}` }),
								AskedForFile: ({ name }) => PageMessage.Told({ text: `Asked: ${name}` })
							}
						})
					)
				),
			h.output.class('block p-4 text-sm').children(told)
		);
	}
});

export const runsWith = <Needs>(sources: Layer.Layer<PanelSource, never, Needs>) => ({
	routes: AppRoute,
	home: HOME,
	title: 'Runs',
	person: CurrentPerson,
	layer: SignedInApp.toLayer(
		RunsPage.pipe(
			Component.provide(({ person }: typeof SignedInApp.props.Type) =>
				panelQueries(DemoAdmin.resources, () => true, {
					routes: AppRoute as never,
					desks: new Map(),
					ownPages: []
				}).pipe(Layer.provide(sources), Layer.provideMerge(Caller.layer(idIn(person))))
			)
		)
	)
});

import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import type { PanelSource, SourceOf } from '#repo/core/internal';
import { Input } from '#repo/components/internal';
import { bindFields } from '#repo/fields/internal';
import { fieldTypes } from '#repo/fields';
import {
	Caller,
	entryOf,
	searchableIn,
	SearchAgain,
	searchingOf,
	searchQueries,
	SignedInApp,
	type kitOf
} from '#repo/ui/internal';
import { holds } from '../acting.ts';
import { DemoAdmin } from '../admin.ts';
import { personWith } from '../ChoosePerson.ts';
import { AppRoute, DemoSources, HOME } from '../pages.ts';

const setup = {
	panel: DemoAdmin,
	fieldTypes,
	bound: bindFields(DemoAdmin, fieldTypes),
	routes: AppRoute,
	personOf: personWith,
	holds: (id: string) => holds(personWith(id)),
	cellsOf: () => ({})
} as unknown as Parameters<typeof kitOf>[0];

const { queries, shown } = searchingOf(
	new Map(
		setup.panel.resources.map((resource) => [resource.resourceName, entryOf(setup, resource)])
	),
	setup.routes
);

const SearchMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Tried: { term: Schema.String, only: Schema.String }
});

const SearchPage = Html.component({
	name: 'SearchPage',
	props: SignedInApp.props,
	model: Schema.Struct({ term: Schema.String }),
	message: SearchMessage,
	queries
}).make({
	init: () => ({ term: '' }),
	update: {
		Typed: ($, { text }) => $.evolve({ term: () => text }),
		Tried: ($, asked) => $.run(SearchAgain.make(asked).pipe(Command.asNoop))
	},
	view: (h, { term: typed }) => {
		const { stands, term, groups, unanswered } = shown(typed, h.queries);
		return h.main.children(
			Input(h, {
				props: {},
				onUpdate: ({ value }) => SearchMessage.Typed({ text: value })
			}).attr('aria-label', 'Search everything'),
			h.output.children(`${stands} ${term}`.trim()),
			h.ul.children(
				groups.map(({ resource, title, count, hits, all }) =>
					h.li.key(resource).children(
						`${title} ${count}: `,
						hits.map(({ id, title, href }) =>
							h.a.key(id).attr('href', href).children(`${title}; `)
						),
						all && h.a.key('all').attr('href', all.href).children(all.text)
					)
				)
			),
			unanswered.map(({ resource, title, isAsking }) =>
				h.button
					.key(resource)
					.attr('type', 'button')
					.on('click', () => SearchMessage.Tried({ term, only: resource }))
					.children(isAsking ? `Searching ${title}` : `Try ${title} again`)
			)
		);
	}
});

export const searchWith = (panel?: Layer.Layer<PanelSource>) => ({
	routes: AppRoute,
	home: HOME,
	layer: SignedInApp.toLayer(
		SearchPage.pipe(
			Component.provide(({ person }: typeof SignedInApp.props.Type) =>
				searchQueries(
					searchableIn(DemoAdmin.resources, personWith(person), holds(personWith(person)))
				).pipe(
					Layer.provide(
						(panel ? Layer.merge(DemoSources, panel) : DemoSources) as unknown as Layer.Layer<
							SourceOf<string>,
							never,
							Layer.Services<typeof DemoSources>
						>
					),
					Layer.provideMerge(Caller.layer(person))
				)
			)
		)
	)
});

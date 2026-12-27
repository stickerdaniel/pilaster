import * as Schema from 'effect/Schema';
import { Head, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { FileTextIcon } from '#repo/components/internal';
import type { AnyPage } from '#repo/core/internal';
import type { Setup } from './kit.ts';
import { HEADING, PAGE } from './parts.ts';
import { ownPageTo, pathOf } from './routes.ts';
import type { PageViews } from './views.ts';

type OwnView = Component.Lazy<
	{ readonly person: string },
	never,
	never,
	never,
	Record<never, never>
>;

const framed = (title: string, view: OwnView) =>
	Html.component({
		name: 'OwnPage',
		props: Schema.Struct({ person: Schema.String }),
		model: Schema.Null,
		message: Schema.Never
	}).make({
		init: () => null,
		update: ($) => $.model,
		head: () => [Head.title(title)],
		view: (h) =>
			h.div.class(PAGE).children(
				h.h1.class(HEADING).attr('tabindex', '-1').children(title),
				view(h, {
					props: h.props,
					fallback: ({ _tag }) =>
						_tag === 'Failure'
							? h.p
									.attr('role', 'alert')
									.children('This page did not open. Reload it to try again.')
							: h.el('template')
				})
			)
	});

export const ownPageOf = (
	{ holds }: Setup,
	{ pageName, title, group = '', right }: AnyPage,
	{ page, icon = FileTextIcon }: PageViews
) => {
	const view = page as unknown as OwnView;
	return {
		title,
		group,
		icon,
		tag: ownPageTo(pageName)._tag,
		href: pathOf(pageName),
		view,
		Page: framed(title, view),
		mayOpen: (person: string) => right === undefined || holds(person)(right)
	};
};
export type OwnPage = ReturnType<typeof ownPageOf>;

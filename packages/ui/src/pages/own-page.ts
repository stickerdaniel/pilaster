import * as Schema from 'effect/Schema';
import { Head, type Component } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { FileTextIcon } from '#repo/components/internal';
import type { AnyPage } from '#repo/core/internal';
import { idIn } from '../session/person.ts';
import { pageNotArrived } from './fallbacks.ts';
import type { Setup } from './kit.ts';
import { HEADING, PAGE } from './parts.ts';
import { addressOf, ownPageTo } from './routes.ts';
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
					props: { person: idIn(h.props.person) },
					fallback: ({ _tag }) => (_tag === 'Failure' ? pageNotArrived(h) : h.el('template'))
				})
			)
	});

export const ownPageOf = (
	{ holds, routes }: Setup,
	{ pageName, title, group = '', right }: AnyPage,
	{ page, icon = FileTextIcon }: PageViews
) => {
	const view = page as unknown as OwnView;
	return {
		title,
		group,
		icon,
		tag: ownPageTo(pageName)._tag,
		href: addressOf(routes, pageName),
		view,
		Page: framed(title, view),
		mayOpen: (person: string) => right === undefined || holds(person)(right)
	};
};
export type OwnPage = ReturnType<typeof ownPageOf>;

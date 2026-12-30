import * as Schema from 'effect/Schema';
import type { Component, View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { cn, Icon, IconShapes, Tooltip, TooltipContent } from '#repo/components/internal';
import { Choice } from './pages/person-store.ts';
import { AT_ICON, IN_ROW, waitingIn, waitingMark } from './pages/waiting.ts';

const Way = Schema.Struct({
	label: Schema.String,
	entry: Schema.String,
	href: Schema.String,
	active: Schema.Boolean,
	mark: Schema.optionalKey(Schema.Struct({ icon: IconShapes, text: Schema.String })),
	waiting: Schema.optionalKey(Schema.Int)
});
export type Way = typeof Way.Type;

export const MenuLink = Schema.Struct({
	...Way.fields,
	icon: IconShapes,
	group: Schema.String,
	lenses: Schema.optionalKey(Schema.Array(Way)),
	views: Schema.optionalKey(Schema.Array(Way)),
	pinned: Schema.optionalKey(Schema.Boolean),
	alsoCalled: Schema.optionalKey(Schema.Array(Schema.String))
});
export type MenuLink = typeof MenuLink.Type;

export const MenuShape = Schema.Literals(['wide', 'narrow', 'sheet']);
export type MenuShape = typeof MenuShape.Type;

export const Changed = {
	Chose: { key: Schema.String, choice: Schema.NullOr(Choice) }
};

const MOST_IN_ONE_LIST = 12;
export const entriesOf = (links: readonly MenuLink[]) =>
	links.flatMap(({ entry, lenses = [] }) =>
		entry === '' ? [] : [entry, ...lenses.map((lens) => lens.entry)]
	);
export const isLong = (links: readonly MenuLink[]) => entriesOf(links).length > MOST_IN_ONE_LIST;

type Trigger = Component.Headless.Parts<typeof Tooltip>['trigger'];

export const RING =
	'rounded-md outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring';
export const ROW = `flex items-center gap-2 p-2 text-sm hover:bg-sidebar-accent/65 aria-[current]:bg-sidebar-accent aria-[current]:font-medium aria-[current]:text-sidebar-accent-foreground ${RING}`;

export const heightIn = (shape: MenuShape) => (shape === 'sheet' ? 'h-10' : 'h-8');
export const gapIn = (shape: MenuShape) => (shape === 'sheet' ? '' : 'gap-1');

const waysIn = ({ lenses = [], views = [] }: Partial<MenuLink>) => [...lenses, ...views];
export const isOpen = (link: MenuLink) => link.active || waysIn(link).some(({ active }) => active);

export const rowsOf = <Msg>(
	h: Html.H<Msg>,
	{
		shape,
		named,
		to,
		onKey
	}: {
		readonly shape: MenuShape;
		readonly named: string | null;
		readonly to: {
			readonly Left: () => Msg;
			readonly Named: (named: { readonly name: string }) => Msg;
			readonly Unnamed: (named: { readonly name: string }) => Msg;
		};
		readonly onKey?: (entry: string, pressed: { key: string; alt: boolean }) => Msg | undefined;
	}
) => {
	const isNarrow = shape === 'narrow';

	const tipped = (
		key: string,
		name: string,
		drawn: (trigger: Trigger) => View.Content<Msg>,
		side: 'right' | 'bottom' = 'right'
	) =>
		Tooltip(h, {
			key,
			props: { open: named === key, side, sideOffset: 8, delay: 200 },
			onEmit: {
				RequestedOpen: () => to.Named({ name: key }),
				RequestedClose: () => to.Unnamed({ name: key })
			},
			view: (tooltip) =>
				h.li.children(
					drawn(tooltip.trigger),
					named === key && TooltipContent(h, tooltip).attr('aria-hidden', 'true').children(name)
				)
		});

	const way = (link: Way & Partial<MenuLink>) => {
		const { label, entry, href, active, icon, mark } = link;
		return h.a
			.class(cn(ROW, heightIn(shape), isNarrow && 'relative'))
			.attrs({
				href,
				'aria-description': mark?.text,
				'aria-current': active
					? 'page'
					: isNarrow && waysIn(link).some((each) => each.active)
						? 'true'
						: undefined
			})
			.on('click', to.Left())
			.on('keydown', (pressed) => onKey?.(entry, pressed), { preventDefault: true })
			.children(
				icon && Icon(h, icon, 'size-4 shrink-0'),
				h.span.class(isNarrow ? 'sr-only' : 'min-w-0 truncate').children(label),
				waitingMark(
					h,
					isNarrow ? waitingIn(link) : (link.waiting ?? 0),
					isNarrow ? AT_ICON : IN_ROW
				),
				mark && Icon(h, mark.icon, 'ml-auto size-3.5 shrink-0 text-muted-foreground')
			);
	};

	const row = (link: MenuLink) => {
		const { label, href, lenses, views } = link;
		const ways = waysIn(link);
		if (isNarrow) return tipped(href, label, (trigger) => trigger(way(link)));
		return h.li.key(href).children(
			way(link),
			ways.length > 0 &&
				h.ul
					.class(cn('mt-1 mr-3.5 ml-3.75 flex flex-col border-l px-2.5 py-0.5', gapIn(shape)))
					.attr(
						'aria-label',
						`${views?.length ? (lenses?.length ? 'Lenses and views' : 'Views') : 'Lenses'} of ${label}`
					)
					.children(
						ways.map((each) =>
							each.mark
								? tipped(each.href, each.mark.text, (trigger) => trigger(way(each)), 'bottom')
								: h.li.key(each.href).children(way(each))
						)
					)
		);
	};
	return { row, tipped };
};

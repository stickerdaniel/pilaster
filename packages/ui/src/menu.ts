import * as Schema from 'effect/Schema';
import { UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	AccountMenu,
	Avatar,
	ChevronRightIcon,
	cn,
	Destination,
	Icon,
	ServerCogIcon,
	Tooltip,
	TooltipContent
} from '#repo/components/internal';
import { Logo } from './logo.ts';

const IconShapes = Schema.Array(
	Schema.Tuple([Schema.String, Schema.Record(Schema.String, Schema.String)])
);
const Way = Schema.Struct({ label: Schema.String, href: Schema.String, active: Schema.Boolean });
type Way = typeof Way.Type;
const Link = Schema.Struct({
	...Way.fields,
	icon: IconShapes,
	group: Schema.String,
	lenses: Schema.optionalKey(Schema.Array(Way))
});
type Link = typeof Link.Type;

const Account = Schema.Struct({
	name: Schema.String,
	detail: Schema.String,
	initials: Schema.String,
	signOut: Schema.String,
	links: Schema.Array(Schema.Struct({ title: Schema.String, ...Destination.fields }))
});

export const MenuProps = Schema.Struct({
	title: Schema.String,
	logo: Schema.UndefinedOr(Schema.String),
	home: Schema.String,
	links: Schema.Array(Link),
	folded: Schema.Array(Schema.String),
	account: Account,
	footer: Schema.UndefinedOr(Schema.String)
});

const MenuMessage = UiSchema.TaggedEnum({
	Left: {},
	AskedForKeys: {},
	ToggledGroup: { group: Schema.String, folded: Schema.Boolean },
	Named: { href: Schema.String },
	Unnamed: { href: Schema.String }
});
const MenuEvents = UiSchema.TaggedEnum({
	Left: {},
	AskedForKeys: {},
	ToggledGroup: { group: Schema.String, folded: Schema.Boolean }
});

const RING = 'rounded-md outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring';

const isOpen = ({ active, lenses = [] }: Link) => active || lenses.some((lens) => lens.active);

export const Menu = Html.component({
	name: 'Menu',
	props: Schema.Struct({
		...MenuProps.fields,
		shape: Schema.Literals(['wide', 'narrow', 'sheet'])
	}),
	model: Schema.Struct({ named: Schema.NullOr(Schema.String) }),
	message: MenuMessage,
	events: MenuEvents,
	restore: false
}).make({
	init: () => ({ named: null }),
	update: {
		Left: ($) => $.emit(MenuEvents.Left()),
		AskedForKeys: ($) => $.emit(MenuEvents.AskedForKeys()),
		ToggledGroup: ($, { group, folded }) => $.emit(MenuEvents.ToggledGroup({ group, folded })),
		Named: ($, { href }) => $.evolve({ named: () => href }),
		Unnamed: ($, { href }) => $.evolve({ named: (named) => (named === href ? null : named) })
	},
	view: (h, { named }) => {
		const { title, logo, home, folded, footer, shape } = h.props;
		const { name, detail, initials, signOut, links } = h.props.account;
		const isNarrow = shape === 'narrow';
		const isSheet = shape === 'sheet';
		const [height, gap] = isSheet ? ['h-10', ''] : ['h-8', 'gap-1'];
		const text = isNarrow ? 'sr-only' : 'min-w-0 truncate';

		const way = ({ label, href }: Way, current: 'page' | 'true' | undefined, icon?: Link['icon']) =>
			h.a
				.class(
					cn(
						'flex items-center gap-2 p-2 text-sm hover:bg-sidebar-accent/65 aria-[current]:bg-sidebar-accent aria-[current]:font-medium aria-[current]:text-sidebar-accent-foreground',
						RING,
						height
					)
				)
				.attrs({ href, 'aria-current': current })
				.children(icon && Icon(h, icon, 'size-4 shrink-0'), h.span.class(text).children(label));
		const wayOut = (link: Way, icon?: Link['icon']) =>
			way(link, link.active ? 'page' : undefined, icon).on('click', MenuMessage.Left());

		const entry = (link: Link) => {
			const { label, href, icon, lenses = [] } = link;
			return h.li.key(href).children(
				wayOut(link, icon),
				lenses.length > 0 &&
					h.ul
						.class(cn('mt-1 mr-3.5 ml-3.75 flex flex-col border-l px-2.5 py-0.5', gap))
						.attr('aria-label', `Lenses of ${label}`)
						.children(lenses.map((lens) => h.li.key(lens.href).children(wayOut(lens))))
			);
		};
		const iconEntry = (link: Link) => {
			const { label, href, icon, active } = link;
			return Tooltip(h, {
				key: href,
				props: { open: named === href, side: 'right', sideOffset: 8, delay: 200 },
				onEmit: {
					RequestedOpen: () => MenuMessage.Named({ href }),
					RequestedClose: () => MenuMessage.Unnamed({ href })
				},
				view: (tooltip) =>
					h.li.children(
						tooltip.trigger(way(link, active ? 'page' : isOpen(link) ? 'true' : undefined, icon)),
						named === href && TooltipContent(h, tooltip).attr('aria-hidden', 'true').children(label)
					)
			});
		};

		const groups = Map.groupBy(h.props.links, ({ group }) => group);
		const groupOf = ([group, links]: readonly [string, readonly Link[]], index: number) => {
			const isFolded = folded.includes(group);
			const shown = isNarrow || !isFolded ? links : links.filter(isOpen);
			return h.div
				.key(group)
				.class(cn(isNarrow && index > 0 && 'border-t pt-2'))
				.children(
					group !== '' &&
						!isNarrow &&
						h.button
							.class(
								cn(
									'flex w-full items-center gap-2 px-2 text-left text-xs font-medium text-sidebar-foreground/70 hover:text-sidebar-foreground',
									RING,
									height
								)
							)
							.attrs({ type: 'button', 'aria-expanded': isFolded ? 'false' : 'true' })
							.on('click', MenuMessage.ToggledGroup({ group, folded: !isFolded }))
							.children(
								h.span.class('min-w-0 flex-1 truncate').children(group),
								Icon(h, ChevronRightIcon, cn('size-3.5 shrink-0', !isFolded && 'rotate-90'))
							),
					shown.length > 0 &&
						h.ul
							.class(cn('flex flex-col', gap))
							.attr('aria-label', group === '' ? undefined : group)
							.children(shown.map((link) => (isNarrow ? iconEntry(link) : entry(link))))
				);
		};

		return h.div.class(cn('flex min-h-0 flex-1 flex-col', isNarrow ? 'w-8' : 'w-68')).children(
			h.a
				.class(
					cn(
						'flex h-9 items-center gap-2 text-base font-semibold',
						RING,
						isNarrow ? 'my-2 justify-center' : 'm-2 px-1.75'
					)
				)
				.attr('href', home)
				.children(
					logo === undefined ? Icon(h, ServerCogIcon, 'size-5') : Logo(h, logo, 'size-5'),
					isNarrow ? h.span.class('sr-only').children(title) : title
				),
			h.nav
				.class(
					cn(
						'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2',
						isNarrow && '-mx-2 [scrollbar-width:none]'
					)
				)
				.attr('aria-label', 'Menu')
				.children([...groups].map(groupOf)),
			AccountMenu(h, {
				key: 'account',
				props: { side: isSheet ? 'top' : 'right', narrow: isNarrow, links, signOut },
				slots: {
					person: [
						h.span
							.class('contents')
							.attr('title', isNarrow ? name : undefined)
							.children(Avatar(h, { fallback: initials })),
						h.span
							.class(isNarrow ? 'sr-only' : 'grid min-w-0 flex-1 text-sm leading-tight')
							.children(
								h.span.class('truncate font-medium').attr('title', name).children(name),
								h.span.class('truncate text-xs text-muted-foreground').children(detail)
							)
					]
				},
				onEmit: {
					Left: () => MenuMessage.Left(),
					AskedForKeys: () => MenuMessage.AskedForKeys()
				}
			}),
			footer &&
				!isNarrow &&
				h.p.class('px-2 pt-1.5 pb-1 text-xs text-pretty text-muted-foreground').children(footer)
		);
	}
});

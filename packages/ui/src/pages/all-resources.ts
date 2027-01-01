import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Component, Mount, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	ArrowLeftIcon,
	Button,
	cn,
	Dialog,
	Icon,
	Input,
	PinIcon,
	PopupPortal,
	SearchIcon,
	XIcon
} from '#repo/components/internal';
import { listening } from '../focus.ts';
import { MenuLink, MenuShape } from '../menu-rows.ts';
import { openedIn } from './own-store.ts';
import { Kept } from './person-store.ts';
import { IN_ROW, waitingMark } from './waiting.ts';

const Message = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Left: {},
	Closed: {},
	Settled: {},
	Pinned: { entry: Schema.String, is: Schema.Boolean }
});
const Events = UiSchema.TaggedEnum({
	Left: {},
	Closed: {},
	Settled: {},
	Pinned: { entry: Schema.String, is: Schema.Boolean }
});

const MUTED = 'text-muted-foreground';
const HIT = 'data-hit';

const SIDEBAR = { wide: '18rem', narrow: '3rem' };
const EDGE = '0.5rem';
const BESIDE =
	'overflow-hidden rounded-xl bg-background text-foreground shadow-lg ring-1 ring-foreground/10';
const IN_DRAWER = 'inset-y-0 left-0 w-72 border-r bg-sidebar p-2 text-sidebar-foreground';

const MoveAmongHits = Mount.make('MoveAmongHits', {}, (panel: HTMLElement) =>
	Effect.map(listening, ({ signal }) => {
		panel.addEventListener(
			'keydown',
			(event) => {
				const { key, target } = event;
				if (event.isComposing) return;
				const field = panel.querySelector('input');
				const hits = [...panel.querySelectorAll<HTMLElement>(`[${HIT}]`)];
				const isInField = target === field;
				if (key === 'Enter' && isInField && field?.value.trim()) return hits[0]?.click();
				const by = { ArrowDown: 1, ArrowUp: -1 }[key];
				const row = target instanceof Element ? target.closest('li') : null;
				const at = hits.findIndex((hit) => hit.closest('li') === row);
				if (!by || event.altKey || (!isInField && at < 0) || (isInField && by < 0)) return;
				event.preventDefault();
				(isInField ? hits[0] : at + by < 0 ? field : hits[at + by])?.focus();
			},
			{ signal }
		);
		return Component.noop;
	})
);

interface Place extends MenuLink {
	readonly of?: string;
}

const placesIn = (links: readonly MenuLink[]) =>
	links.flatMap((link): Place[] => {
		const { icon, label, alsoCalled = [], lenses = [] } = link;
		const group = `Lens of ${label}`;
		return [link, ...lenses.map((lens) => ({ ...lens, icon, group, alsoCalled, of: label }))];
	});

const rankOf = (words: readonly string[], { label, group, alsoCalled = [] }: Place) => {
	const parts = [label, group, ...alsoCalled].map((part) => part.toLowerCase());
	return [1, 2, parts.length].findIndex((count) => {
		const names = parts.slice(0, count).join(' ');
		return words.every((word) => names.includes(word));
	});
};

const found = (places: readonly Place[], typed: string) => {
	const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
	return places
		.map((place) => ({ place, rank: rankOf(words, place) }))
		.filter(({ rank }) => rank >= 0)
		.sort((a, b) => a.rank - b.rank)
		.map(({ place }) => place);
};

const dayOf = (at: number) =>
	new Date(at).toLocaleDateString('en', { month: 'short', day: 'numeric' });

export const AllResources = Html.component({
	name: 'AllResources',
	props: Schema.Struct({
		shape: MenuShape,
		popupId: Schema.String,
		open: Schema.Boolean,
		links: Schema.Array(MenuLink),
		pins: Schema.UndefinedOr(Schema.Array(Schema.String)),
		stored: Kept,
		note: Schema.NullOr(Schema.String)
	}),
	model: Schema.Struct({ text: Schema.String }),
	message: Message,
	events: Events,
	restore: false
}).make({
	init: () => ({ text: '' }),
	update: {
		Typed: (_, { text }) => ({ text }),
		Left: ($) => $.emit(Events.Left()),
		Closed: ($) => $.emit(Events.Closed()),
		Settled: ($) => $.emit(Events.Settled()),
		Pinned: ($, pinned) => $.emit(Events.Pinned(pinned))
	},
	view: (h, { text }) => {
		const { shape, popupId, open, links, pins, stored, note } = h.props;
		const isSheet = shape === 'sheet';
		const height = isSheet ? 'min-h-10' : 'h-7';
		const typed = text.trim();
		const places = placesIn(links);
		const hits = typed === '' ? [] : found(places, typed);

		const marked = (label: string) => {
			const at = label.toLowerCase().indexOf(typed.toLowerCase());
			if (typed === '' || at < 0) return label;
			const end = at + typed.length;
			return [
				label.slice(0, at),
				h.b.class('font-semibold').children(label.slice(at, end)),
				label.slice(end)
			];
		};

		const row = (place: Place, isFirst = false) => {
			const { label, entry, href, icon, group, active, of } = place;
			const isPinned = pins?.includes(entry) === true;
			const at = openedIn(stored, entry);
			const isHit = typed !== '';
			return h.li
				.key(entry)
				.class(
					cn(
						'group/row relative flex items-center rounded-md hover:bg-muted',
						(active || isFirst) && 'bg-muted'
					)
				)
				.children(
					h.a
						.class(
							cn(
								'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
								height,
								isHit && (isSheet ? 'min-h-13' : 'h-8'),
								!isHit && of && 'pl-10'
							)
						)
						.attrs({ href, [HIT]: '', 'aria-current': active ? 'page' : undefined })
						.on('click', Message.Left())
						.children(
							(isHit || !of) && Icon(h, icon, 'size-4 shrink-0'),
							h.span
								.class(cn('min-w-0', isHit && (isSheet ? 'flex flex-col py-1' : 'grid flex-1')))
								.style(isHit && !isSheet ? { gridTemplateColumns: '11.5rem 8.5rem 1fr' } : {})
								.children(
									h.span.class('block truncate').attr('title', label).children(marked(label)),
									isHit && ' ',
									isHit &&
										h.span
											.class(cn('truncate', MUTED, isSheet && 'text-xs'))
											.children(group, isSheet && at !== undefined && `, opened ${dayOf(at)}`),
									isHit && !isSheet && at !== undefined && ' ',
									isHit &&
										!isSheet &&
										at !== undefined &&
										h.span.class(`truncate ${MUTED}`).children(`Opened ${dayOf(at)}`)
								),
							!isHit && waitingMark(h, place.waiting ?? 0, IN_ROW)
						),
					pins &&
						Button(h, {
							variant: 'ghost',
							size: 'icon-sm',
							class: cn(
								'text-muted-foreground',
								isSheet ? 'size-10' : 'h-7',
								isPinned
									? 'text-foreground'
									: !isFirst &&
											!isSheet &&
											'opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100'
							),
							onPress: Message.Pinned({ entry, is: !isPinned })
						})
							.attrs({
								'aria-label': `Pin ${label}`,
								'aria-pressed': isPinned ? 'true' : 'false'
							})
							.children(Icon(h, PinIcon).attr('fill', isPinned ? 'currentColor' : 'none'))
				);
		};

		const directory = () =>
			h.div.style(isSheet ? {} : { columns: '11.5rem', columnGap: '2.5rem' }).children(
				[...Map.groupBy(links, ({ group }) => group)].map(([group, inGroup]) =>
					h.section
						.key(group)
						.class('break-inside-avoid pb-4')
						.children(
							group !== '' &&
								h.h3
									.class(`flex items-center px-2 text-xs font-medium ${MUTED} ${height}`)
									.children(group),
							h.ul
								.attr('aria-label', group === '' ? undefined : group)
								.children(placesIn(inGroup).map((place) => row(place)))
						)
				)
			);

		return Dialog(h, {
			props: { open, id: popupId, modal: false },
			onEmit: {
				RequestedOpen: () => undefined,
				RequestedClose: () => Message.Closed(),
				Settled: ({ open }) => (open ? undefined : Message.Settled())
			},
			view: (dialog) => {
				const close = (label: string, icon: typeof XIcon, own: string) =>
					Button(h, {
						variant: 'ghost',
						size: 'icon-sm',
						class: own,
						element: dialog.close(h.button)
					})
						.attr('aria-label', label)
						.children(Icon(h, icon));
				const popup = dialog
					.popup(
						h.div.class(
							cn(
								'fixed z-50 flex flex-col text-sm outline-hidden transition-opacity duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0',
								isSheet ? IN_DRAWER : BESIDE
							)
						)
					)
					.style(
						shape === 'sheet'
							? {}
							: {
									top: EDGE,
									left: SIDEBAR[shape],
									width: `min(71.5rem, calc(100vw - ${SIDEBAR[shape]} - ${EDGE}))`,
									maxHeight: `calc(100dvh - 2 * ${EDGE})`
								}
					)
					.attr('data-slot', 'all-resources')
					.onMount(MoveAmongHits())
					.children(
						h.div
							.class(
								cn(
									'flex shrink-0 items-center',
									isSheet ? 'flex-wrap gap-y-2 px-2 pb-2' : 'h-16 gap-6 border-b px-4'
								)
							)
							.children(
								isSheet && close('Back to the menu', ArrowLeftIcon, '-ml-2 size-10'),
								dialog
									.title(h.h2.class('text-base font-semibold'))
									.children(
										'All resources',
										h.span
											.class(`ml-2 font-normal ${MUTED} tabular-nums`)
											.children(String(places.length))
									),
								h.div.class(cn('relative', isSheet ? 'w-full' : 'w-72')).children(
									Icon(
										h,
										SearchIcon,
										`pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 ${MUTED}`
									),
									dialog
										.initialFocus(
											Input(h, {
												class: cn('pr-8 pl-10', isSheet && 'h-10 bg-background'),
												props: { value: text },
												onUpdate: ({ value }) => Message.Typed({ text: value })
											})
										)
										.attrs({
											'aria-label': 'Find a resource',
											placeholder: 'Find a resource...',
											autocomplete: 'off',
											enterkeyhint: 'go'
										})
										.on(
											'keydown',
											({ key }) =>
												key === 'Escape' && text !== '' ? Message.Typed({ text: '' }) : undefined,
											{ preventDefault: true }
										),
									text !== '' &&
										Button(h, {
											variant: 'ghost',
											size: 'icon-sm',
											class: `absolute inset-y-0 right-0 my-auto ${MUTED}`,
											onPress: Message.Typed({ text: '' })
										})
											.attrs({ 'aria-label': 'Clear', tabindex: '-1' })
											.on('mousedown', () => undefined, { preventDefault: 'always' })
											.children(Icon(h, XIcon))
								),
								!isSheet && close('Close', XIcon, 'ml-auto')
							),
						note !== null &&
							h.p
								.class(cn('shrink-0 text-pretty', isSheet ? 'px-2 pb-2' : 'px-4 pt-3'))
								.children(note),
						h.div
							.class(
								cn(
									'min-h-0 flex-1 scroll-p-1 overflow-y-auto overscroll-contain outline-hidden',
									!isSheet && 'px-4 pt-3 pb-4'
								)
							)
							.attr('tabindex', '-1')
							.children(
								typed === ''
									? directory()
									: hits.length > 0
										? h.ul
												.attr('aria-label', 'Hits')
												.children(hits.map((place, index) => row(place, index === 0)))
										: h.p
												.class(`px-2 py-1 ${MUTED}`)
												.children(
													`No match for "${typed}". Check the spelling, or type fewer letters.`
												)
							),
						h.div
							.class('sr-only')
							.attr('role', 'status')
							.children(
								typed === ''
									? ''
									: hits[0]
										? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}, Enter will open ${hits[0].label}`
										: 'No match'
							)
					);
				return PopupPortal(h, dialog, () => [
					shape !== 'sheet' &&
						h.div
							.class('fixed z-50 rounded-xl bg-black/10')
							.style({ inset: `${EDGE} ${EDGE} ${EDGE} ${SIDEBAR[shape]}` })
							.attr('aria-hidden', 'true'),
					popup
				]);
			}
		});
	}
});

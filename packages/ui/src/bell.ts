import * as Schema from 'effect/Schema';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { BellIcon, cn, Icon } from '#repo/components/internal';
import { MenuShape, RING } from './menu-rows.ts';
import { popupFallback } from './pages/fallbacks.ts';

const MOST_SHOWN = 99;
const TITLE = 'Notices';

export const Bell = Schema.Struct({ unread: Schema.Int, asked: Schema.Number });
export type Bell = typeof Bell.Type;

export const AskedForRun = { id: Schema.String, file: Schema.NullOr(Schema.String) };
export const WantedRun = Schema.Struct({ ...AskedForRun, turn: Schema.Int });

const Counted = { unread: Schema.Int, at: Schema.NullOr(Schema.Number) };

export const unreadText = (unread: number) =>
	unread > MOST_SHOWN ? `more than ${MOST_SHOWN} unread` : `${unread} unread`;

const Message = UiSchema.TaggedEnum({
	Pressed: {},
	Closed: {},
	Left: {},
	Counted,
	AskedForRun
});
const Events = UiSchema.TaggedEnum({ Left: {}, AskedForRun });

const NoticesPanel = Component.lazy('NoticesPanel', () =>
	import('./pages/notices.ts').then(({ NoticesPanel }) => NoticesPanel)
);

export const NoticesBell = Html.component({
	name: 'NoticesBell',
	props: Schema.Struct({ ...Bell.fields, person: Schema.String, shape: MenuShape }),
	model: Schema.Struct({
		open: Schema.NullOr(Schema.Boolean),
		told: Schema.NullOr(Schema.Struct(Counted))
	}),
	message: Message,
	events: Events,
	restore: false
}).make({
	init: () => ({ open: null, told: null }),
	update: {
		Pressed: ($) => $.evolve({ open: (open) => !open }),
		Closed: ($) => $.evolve({ open: () => false }),
		Left: ($, left) => $.evolve({ open: () => false }).emit(left),
		Counted: ($, { unread, at }) => $.evolve({ told: () => ({ unread, at }) }),
		AskedForRun: ($, asked) => $.evolve({ open: () => false }).emit(Events.Left(), asked)
	},
	view: (h, { open, told }) => {
		const { asked, person, shape } = h.props;
		const isSheet = shape === 'sheet';
		const isNarrow = shape === 'narrow';
		const unread = told && (told.at === null || told.at >= asked) ? told.unread : h.props.unread;
		const isOpen = open === true;
		const popupId = `notices-${isSheet ? 'sheet' : 'sidebar'}`;
		return h.div.class('contents').children(
			h.button
				.key('bell')
				.class(
					cn(
						'relative flex shrink-0 items-center justify-center hover:bg-sidebar-accent aria-expanded:bg-sidebar-accent',
						RING,
						isSheet ? 'size-10' : 'size-8'
					)
				)
				.attrs({
					type: 'button',
					title: TITLE,
					'aria-label': unread > 0 ? `${TITLE}, ${unreadText(unread)}` : TITLE,
					'aria-haspopup': 'dialog',
					'aria-expanded': `${isOpen}`,
					'aria-controls': isOpen ? popupId : undefined
				})
				.on('click', Message.Pressed())
				.children(
					Icon(h, BellIcon, 'size-4'),
					unread > 0 &&
						h.span
							.class(
								cn(
									'absolute h-4 min-w-4 rounded-full bg-primary px-0.5 text-center text-[11px]/4 font-semibold text-primary-foreground tabular-nums ring-2 ring-sidebar',
									isSheet ? 'top-1.25 left-5.25' : isNarrow ? 'top-px right-px' : 'top-px left-3.75'
								)
							)
							.attr('aria-hidden', 'true')
							.children(unread > MOST_SHOWN ? `${MOST_SHOWN}+` : `${unread}`)
				),
			h.span
				.key('news')
				.class('sr-only')
				.attr('aria-live', 'polite')
				.children(unread > 0 ? `${TITLE}: ${unreadText(unread)}` : ''),
			open !== null &&
				NoticesPanel(h, {
					key: 'panel',
					props: { open, popupId, person, shape },
					onEmit: (event) => event,
					fallback: ({ _tag }) => popupFallback(h, 'Your notices', _tag === 'Failure')
				})
		);
	}
});

import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { Command, Head, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Avatar,
	Button,
	changesAfter,
	CircleAlertIcon,
	DropdownMenu,
	FocusIfLost,
	Icon,
	isBehind,
	PencilIcon,
	readAt,
	Skeleton,
	Trash2Icon
} from '#repo/ui';
import { BookingRow, type BookingDetails, type HistoryEntry } from '../queries.ts';
import {
	ACTIONS,
	applySaved,
	BookingAction,
	mainActionsOf,
	SavedBooking,
	type BookingState
} from './actions.ts';
import { StatusBadge } from './columns.ts';
import { ago, changedTime, fullTime, initialsOf, pastTime } from './format.ts';
import { ReadBooking } from './reads.ts';

const BookingMessage = UiSchema.TaggedEnum({
	ClickedAction: { action: BookingAction, booking: BookingRow },
	ClickedEdit: { bookingId: Schema.String },
	Landed: {}
});
type BookingMessage = typeof BookingMessage.Type;
type H = Html.H<BookingMessage>;
type Contents = View.Children<BookingMessage, never>;

export const BookingEvents = UiSchema.TaggedEnum({
	Asked: { action: BookingAction, booking: BookingRow },
	OpenedForm: { bookingId: Schema.NullOr(Schema.String) }
});

const Heading = Html.ref('BookingHeading', 'h1');
export const HEADING = 'text-2xl font-bold outline-hidden';

const EVENTS: Readonly<Record<HistoryEntry['event'], string>> = {
	requested: 'Requested',
	changed: 'Changed',
	confirmed: 'Confirmed',
	declined: 'Declined',
	canceled: 'Canceled',
	removed: 'Removed'
};

const field = (h: H, label: string, wide: boolean, ...value: Contents) =>
	h.div
		.class(
			`-mt-px grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 border-t px-2 pt-2 pb-2.25 md:grid-cols-[5.5rem_minmax(0,1fr)]${wide ? ' col-span-full' : ''}`
		)
		.children(
			h.dt.class('text-muted-foreground').children(label),
			h.dd.class('min-w-0 text-pretty wrap-anywhere').children(...value)
		);

const past = (h: H, at: number, now: number) => [
	h.span.class('mr-2').children(pastTime(at, now)),
	h.span.class('inline-block text-muted-foreground').children(ago(at, now))
];

const FIELDS = 'grid overflow-hidden rounded-md border md:grid-cols-2';

type Shown = Omit<BookingDetails, 'status'> & { readonly status: BookingState };

const fields = (h: H, booking: Shown, now: number) => {
	const name = (text: string) => h.span.class('font-medium').children(text);
	return h.dl
		.class(FIELDS)
		.children(
			field(h, 'Room', false, name(booking.room)),
			field(h, 'Team', false, name(booking.team)),
			field(
				h,
				'Person',
				true,
				h.div
					.class('flex items-start gap-2')
					.children(
						Avatar(h, { fallback: initialsOf(booking.person), class: '-my-0.5 size-6' }),
						name(booking.person)
					)
			),
			field(h, 'Start', false, fullTime(booking.start)),
			field(h, 'End', false, fullTime(booking.end)),
			field(h, 'Reason', true, booking.reason || '-'),
			field(h, 'Created', false, ...past(h, booking.history.at(-1)?.at ?? now, now)),
			field(h, 'Updated', false, ...past(h, booking.history[0]?.at ?? now, now)),
			field(h, 'ID', true, h.span.class('font-mono text-xs').children(booking.id))
		);
};

const CHANGED: Readonly<Record<HistoryEntry['changes'][number]['field'], string>> = {
	person: 'Person',
	team: 'Team',
	start: 'Start',
	end: 'End',
	code: 'Code',
	reason: 'Reason'
};

const change = (h: H, { field, before, after }: HistoryEntry['changes'][number]) => {
	const [from, to] =
		typeof before === 'number' && typeof after === 'number'
			? changedTime(before, after)
			: [before || '-', after || '-'];
	return h.p
		.key(field)
		.class('text-pretty wrap-anywhere')
		.children(
			h.span.class('text-muted-foreground').children(CHANGED[field]),
			` ${from} `,
			h.span.attr('aria-hidden', 'true').children('\u2192'),
			h.span.class('sr-only').children('changed to'),
			` ${to}`
		);
};

const history = (h: H, entries: readonly HistoryEntry[], now: number) =>
	h.section
		.class('flex min-w-0 flex-col gap-3')
		.attr('aria-labelledby', h.id('history'))
		.children(
			h.h2
				.class('flex min-h-8 items-center gap-2 text-lg font-semibold')
				.id(h.id('history'))
				.children(
					'History',
					h.span
						.class('text-sm font-normal text-muted-foreground tabular-nums')
						.children(String(entries.length))
				),
			h.ol.class('flex flex-col').children(
				entries.map(({ event, person, message, changes, at }, index) =>
					h.li
						.key(String(entries.length - index))
						.class(
							'relative flex gap-3 pb-5 not-last:before:absolute not-last:before:top-7 not-last:before:bottom-1 not-last:before:left-[11.5px] not-last:before:w-px not-last:before:bg-border last:pb-0'
						)
						.children(
							Avatar(h, { fallback: initialsOf(person), class: 'size-6' }),
							h.div
								.class('min-w-0 flex-1 pt-0.5')
								.children(
									h.p.class('truncate font-medium').attr('title', person).children(person),
									changes.length > 0
										? changes.map((entry) => change(h, entry))
										: h.p.children(EVENTS[event]),
									message !== null &&
										h.p.class('text-pretty wrap-anywhere text-muted-foreground').children(message),
									h.p.class('mt-0.5 text-xs text-muted-foreground').children(pastTime(at, now))
								)
						)
				)
			)
		);

const RAIL =
	'order-first -mb-2 flex flex-row-reverse justify-end gap-2 min-[1100px]:order-none min-[1100px]:mb-0 min-[1100px]:justify-start min-[1100px]:flex-col min-[1100px]:rounded-md min-[1100px]:border min-[1100px]:p-3';

const RAIL_ITEM =
	'w-full gap-2 min-[1100px]:h-8 min-[1100px]:justify-start min-[1100px]:border-transparent min-[1100px]:bg-transparent min-[1100px]:px-1.75 min-[1100px]:font-normal min-[1100px]:shadow-none';

const actions = (h: H, booking: BookingDetails): Contents[number] => {
	const click = (action: BookingAction) => BookingMessage.ClickedAction({ action, booking });
	const edit = BookingMessage.ClickedEdit({ bookingId: booking.id });
	const main = mainActionsOf(booking);
	const { label, danger } = ACTIONS.remove;
	return h.div
		.class(RAIL)
		.attrs({ role: 'group', 'aria-label': 'Actions' })
		.children(
			main.map((action, index) =>
				Button(h, {
					variant: index === 0 && !ACTIONS[action].danger ? 'default' : 'outline',
					size: 'default',
					class: 'max-md:flex-1',
					onPress: click(action)
				})
					.key(action)
					.children(ACTIONS[action].label)
			),
			h.div
				.class(
					main.length > 0
						? 'hidden min-[1100px]:-mx-3 min-[1100px]:mt-1 min-[1100px]:-mb-1 min-[1100px]:block min-[1100px]:border-t min-[1100px]:px-2 min-[1100px]:pt-2'
						: 'flex flex-row-reverse gap-2 max-md:flex-1 max-md:*:flex-1 min-[1100px]:-m-1 min-[1100px]:flex-col min-[1100px]:gap-0'
				)
				.children(
					Button(h, {
						variant: main.length > 0 ? 'ghost' : 'outline',
						size: 'default',
						class: RAIL_ITEM,
						onPress: edit
					}).children(Icon(h, PencilIcon), 'Edit'),
					Button(h, {
						variant: main.length > 0 ? 'ghost' : 'outline',
						size: 'default',
						class: RAIL_ITEM,
						onPress: click('remove')
					}).children(Icon(h, Trash2Icon), label)
				),
			main.length > 0 &&
				h.div.class('min-[1100px]:hidden').children(
					DropdownMenu(h, {
						key: 'more',
						props: {
							label: 'More actions',
							variant: 'outline',
							size: 'icon',
							items: [
								{ value: 'edit', label: 'Edit', danger: false },
								{ value: 'remove', label, danger }
							]
						},
						onEmit: { Picked: ({ value }) => (value === 'edit' ? edit : click('remove')) }
					})
				)
		);
};

const PAGE = 'flex flex-col gap-6 px-4 py-4 text-sm md:py-6 lg:px-6 xl:px-8 2xl:px-16';
const SPLIT =
	'flex flex-col gap-8 min-[1100px]:grid min-[1100px]:grid-cols-[minmax(0,1fr)_18rem] min-[1100px]:items-start';

const loading = (h: H) => {
	const bar = Skeleton(h, { class: 'my-0.5 h-4 w-3/5' });
	return h.div.class(PAGE).children(
		h.div.class('sr-only').attr('role', 'status').children('Loading booking...'),
		h.div.class('flex h-8 items-center').children(Skeleton(h, { class: 'h-6 w-28' })),
		h.div
			.class(SPLIT)
			.attr('aria-hidden', 'true')
			.children(
				Skeleton(h, { class: 'order-first -mb-2 h-9 md:w-52 min-[1100px]:hidden' }),
				h.dl
					.class(FIELDS)
					.children(
						['Room', 'Team', 'Person', 'Start', 'End', 'Reason', 'Created', 'Updated', 'ID'].map(
							(label) => field(h, label, ['Person', 'Reason', 'ID'].includes(label), bar)
						)
					),
				h.div
					.class('flex flex-col gap-3 max-[1099px]:hidden')
					.children([1, 2, 3].map((row) => Skeleton(h, { class: 'h-9' }).key(String(row))))
			)
	);
};

const message = (h: H, title: string, text: string) =>
	h.div
		.class(PAGE)
		.children(
			h.h1.class(HEADING).attr('tabindex', '-1').children(title),
			h.p.class('text-muted-foreground').children(text)
		);

export const BookingPage = Html.component({
	name: 'BookingPage',
	props: Schema.Struct({
		id: Schema.String,
		saved: Schema.Array(SavedBooking),
		covered: Schema.Boolean,
		landings: Schema.Int
	}),
	model: Schema.Null,
	message: BookingMessage,
	events: BookingEvents,
	queries: {
		booking: {
			query: ReadBooking,
			args: ({ props: { id } }) => ({ input: { bookingId: id } })
		}
	}
}).make({
	init: () => null,
	onPropsChange: ({ landings }, previous) =>
		landings === previous.landings ? undefined : BookingMessage.Landed(),
	update: {
		ClickedAction: ($, asked) => $.emit(BookingEvents.Asked(asked)),
		ClickedEdit: ($, { bookingId }) => $.emit(BookingEvents.OpenedForm({ bookingId })),
		Landed: ($) => $.run(FocusIfLost.make({ ref: Heading }).pipe(Command.asNoop))
	},
	head: ({ queries: { booking } }) => [
		Head.title(
			Option.getOrUndefined(AsyncResult.value(booking))?.code ??
				(AsyncResult.isInitial(booking) ? 'Loading booking' : 'Booking')
		)
	],
	view: (h) => {
		const { id, covered } = h.props;
		const result = h.queries.booking;
		if (AsyncResult.isInitial(result)) return loading(h);
		const found = AsyncResult.value(result);
		if (Option.isNone(found))
			return message(h, 'Booking', 'Failed to load this booking. Trying again.');
		if (found.value === null)
			return message(h, 'Booking not found', 'There is no booking at this address.');

		const saved = h.props.saved.filter((change) => change.id === id);
		const { removed } = found.value;
		const booking = applySaved(found.value, changesAfter(saved, result));
		const status = removed ? 'removed' : booking.status;
		const now = readAt(result);
		return h.div.class(PAGE).children(
			h.div.class('flex flex-wrap items-center gap-x-3 gap-y-2').children(
				h.h1.ref(Heading).class(HEADING).attr('tabindex', '-1').children(booking.code),
				StatusBadge(h, status),
				isBehind(saved, result) &&
					h.p
						.class('flex items-center gap-2 md:ml-auto')
						.attr('role', 'status')
						.children(
							Icon(h, CircleAlertIcon, 'size-4 shrink-0'),
							'Saved. This page is not up to date yet.'
						)
			),
			h.div.class(SPLIT).children(
				h.div.class('contents min-[1100px]:block').children(fields(h, booking, now)),
				h.aside
					.class(
						'contents min-[1100px]:sticky min-[1100px]:top-6 min-[1100px]:flex min-[1100px]:min-w-0 min-[1100px]:flex-col min-[1100px]:gap-8'
					)
					.attr('inert', covered ? '' : undefined)
					.children(
						status !== 'removed' && actions(h, { ...booking, status }),
						history(h, booking.history, now)
					)
			)
		);
	}
});

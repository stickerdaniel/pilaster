import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Head, Router, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	FIRST_PAGE,
	Icon,
	pageBefore,
	PagedTable,
	Select,
	XIcon,
	type Position
} from '#repo/ui';
import { BookingStatus } from '../booking.ts';
import { PageSize } from '../queries.ts';
import { AppRoute, BookingSort } from '../routes.ts';
import { bookingColumns, STATUSES } from './columns.ts';
import { BookingReads, CountBookings, FindLastBookingPage, ReadBookingPage } from './reads.ts';

const BookingsRoute = AppRoute.subset(['Bookings']);
type Search = (typeof BookingsRoute.Type)['search'];

const BookingsMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	PausedTyping: { text: Schema.String },
	PickedStatus: { status: Schema.UndefinedOr(BookingStatus) },
	PickedSort: { sort: BookingSort },
	PickedPageSize: { size: Schema.Number },
	MovedPage: { page: Schema.Int, cursor: Schema.NullOr(Schema.String) },
	RefusedCursor: {}
});

const filterOf = ({ search, status }: Search) => ({
	search: search.trim(),
	status: status ?? null
});

const listingOf = (search: Search) => ({
	...filterOf(search),
	sortBy: search.sort.startsWith('start') ? ('start' as const) : ('end' as const),
	descending: search.sort.endsWith('desc'),
	take: search.page_size
});

const positionOf = ({ page, cursor }: Search): Position =>
	page > 1 && cursor !== undefined ? { page, cursor } : FIRST_PAGE;

const pageArgs = (search: Search, after: string | null) => ({
	input: { ...listingOf(search), after }
});

export const BookingsPage = Html.component({
	name: 'BookingsPage',
	props: Schema.Struct({ route: BookingsRoute }),
	model: Schema.Struct({ typing: Schema.NullOr(Schema.String) }),
	message: BookingsMessage,
	restore: () => ({ typing: null }),
	queries: {
		page: {
			query: ReadBookingPage,
			args: ({ props: { route } }) => pageArgs(route.search, positionOf(route.search).cursor),
			dropPrevious: true,
			onChange: (result) =>
				Option.exists(AsyncResult.error(result), ({ _tag }) => _tag === 'Rejected')
					? BookingsMessage.RefusedCursor()
					: undefined
		},
		neighbours: {
			queryMany: ReadBookingPage,
			args: ({ props: { route }, queries }) =>
				Option.match(AsyncResult.value(queries.page), {
					onNone: () => [],
					onSome: (page) => {
						const position = positionOf(route.search);
						return [
							...(position.page > 1 ? [pageBefore(position, page).cursor] : []),
							...(page.next ? [page.next] : [])
						].map((cursor) => pageArgs(route.search, cursor));
					}
				})
		},
		total: {
			query: CountBookings,
			args: ({ props: { route } }) => ({ input: filterOf(route.search) })
		},
		expectedTotal: {
			query: CountBookings,
			args: ({ props: { route } }) => ({ input: filterOf(route.search) }),
			dropPrevious: true
		},
		lastPage: {
			query: FindLastBookingPage,
			args: ({ props: { route } }) => ({ input: listingOf(route.search) }),
			dropPrevious: true
		}
	}
})
	.make({
		init: () => ({ typing: null }),
		update: ($, message) => {
			const { route } = $.props;
			const patch = (
				search: Router.SearchPatch<typeof route>,
				history: 'push' | 'replace' = 'push'
			) =>
				Router.patchSearch(
					AppRoute,
					route,
					{ page: undefined, cursor: undefined, ...search },
					{ history }
				).pipe(Command.asNoop);
			return BookingsMessage.match(message, {
				Typed: ({ text }) => $.evolve({ typing: () => text }),
				PausedTyping: ({ text }) =>
					$.evolve({ typing: () => null }).run(
						patch({ search: text }, route.search.search === '' ? 'push' : 'replace')
					),
				PickedStatus: ({ status }) => $.run(patch({ status })),
				PickedSort: ({ sort }) => $.run(patch({ sort })),
				PickedPageSize: ({ size }) =>
					$.run(patch({ page_size: PageSize.literals.find((known) => known === size) })),
				MovedPage: ({ page, cursor }) => $.run(patch({ page, cursor: cursor ?? undefined })),
				RefusedCursor: () => $.run(patch({}, 'replace'))
			});
		},
		subscriptions: ({ model: { typing } }) => [
			typing !== null &&
				Subscription.make('typing', typing, (text) =>
					Stream.fromEffect(
						Effect.as(Effect.sleep('300 millis'), BookingsMessage.PausedTyping({ text }))
					)
				)
		],
		head: () => [Head.title('Bookings')],
		view: (h, { typing }) => {
			const { search } = h.props.route;
			return h.div
				.class('flex flex-col gap-6 px-4 py-4 md:py-6 lg:px-6 xl:px-8 2xl:px-16')
				.children(
					h.h1.class('text-2xl font-bold').children('Bookings'),
					PagedTable(h, {
						noun: { one: 'booking', other: 'bookings' },
						columns: bookingColumns,
						page: h.queries.page,
						position: positionOf(search),
						pageSize: search.page_size,
						pageSizes: PageSize.literals,
						search: typing ?? search.search,
						sort: search.sort,
						defaultSort: 'start.asc',
						total: AsyncResult.value(h.queries.total),
						expectedTotal: AsyncResult.value(h.queries.expectedTotal),
						lastCursor: AsyncResult.value(h.queries.lastPage),
						filters: h.div.class('flex items-center gap-2').children(
							h.div.class('w-32.5').children(
								Select(h, {
									key: 'status',
									props: {
										label: 'Status',
										items: [
											{ value: 'all', label: 'All statuses' },
											...BookingStatus.literals.map((value) => ({
												value,
												label: STATUSES[value].label
											}))
										],
										value: search.status ?? 'all',
										size: 'default',
										side: 'bottom'
									},
									onEmit: {
										Picked: ({ value }) =>
											BookingsMessage.PickedStatus({
												status: Schema.is(BookingStatus)(value) ? value : undefined
											})
									}
								})
							),
							search.status &&
								Button(h, {
									variant: 'ghost',
									size: 'sm',
									class: 'px-2',
									onPress: BookingsMessage.PickedStatus({ status: undefined })
								}).children(Icon(h, XIcon), 'Clear')
						),
						onSearch: (text) => BookingsMessage.Typed({ text }),
						onSort: (sort) => BookingsMessage.PickedSort({ sort }),
						onPageSize: (size) => BookingsMessage.PickedPageSize({ size }),
						onMove: (position) => BookingsMessage.MovedPage(position)
					})
				);
		}
	})
	.pipe(Component.provide(BookingReads));

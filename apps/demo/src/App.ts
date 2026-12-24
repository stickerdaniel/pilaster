import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Option from 'effect/Option';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Head, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { Shell } from '#repo/ui';
import { BookingAction, RunBookingAction, SavedBooking } from './bookings/actions.ts';
import { Asked, BookingActionSurface } from './bookings/BookingAction.ts';
import { BookingPage } from './bookings/BookingPage.ts';
import { BookingsPage } from './bookings/BookingsPage.ts';
import { BookingReads, demo, ReadBooking } from './bookings/reads.ts';
import { BookingRow } from './queries.ts';
import { AppRoute } from './routes.ts';

const TITLE = 'Admin Panel';

const Place = Schema.Struct({ route: AppRoute, index: Schema.Int });
type Place = typeof Place.Type;

const AppModel = Schema.Struct({
	place: Place,
	next: Schema.NullOr(Place),
	slow: Schema.Boolean,
	list: AppRoute.subset(['Bookings']),
	listIsBefore: Schema.Boolean,
	asked: Schema.NullOr(Asked),
	saved: Schema.Array(SavedBooking)
});

const AppMessage = UiSchema.TaggedEnum({
	ChangedRoute: { place: Place, popped: Schema.Boolean },
	LoadedNext: {},
	WaitedForNext: {},
	AskedForAction: { action: BookingAction, booking: BookingRow },
	SavedAction: { booking: SavedBooking },
	ClosedAction: {},
	SettledAction: {}
});

const AppNavigation = Router.navigable(AppRoute);

const arrive = (model: typeof AppModel.Type, place: Place): typeof AppModel.Type => ({
	...model,
	place,
	next: null,
	slow: false,
	list: place.route._tag === 'Bookings' ? place.route : model.list,
	listIsBefore: model.place.route._tag === 'Bookings' && place.index === model.place.index + 1,
	asked: model.asked && { ...model.asked, open: false }
});

export const App = Html.component({
	name: 'App',
	props: Schema.Struct({ route: AppRoute }),
	model: AppModel,
	message: AppMessage,
	queries: {
		booking: {
			query: ReadBooking,
			args: ({ model: { place, next } }) => {
				const { route } = next ?? place;
				return route._tag === 'Booking' ? { input: { bookingId: route.params.id } } : undefined;
			},
			dropPrevious: true,
			onChange: (result) => (AsyncResult.isInitial(result) ? undefined : AppMessage.LoadedNext())
		}
	}
})
	.make({
		init: ($) => ({
			place: { route: $.props.route, index: 0 },
			next: null,
			slow: false,
			list: AppRoute.Bookings(),
			listIsBefore: false,
			asked: null,
			saved: []
		}),
		update: {
			ChangedRoute: ($, { place, popped }) => {
				const { model } = $;
				const samePath = AppRoute.printPath(place.route) === AppRoute.printPath(model.place.route);
				if (samePath)
					return $.set({
						...arrive(model, place),
						listIsBefore: model.listIsBefore,
						asked: model.asked
					});
				if (popped || place.route._tag !== 'Booking')
					return $.set(arrive(model, place)).viewTransition();
				return $.set({ ...model, next: place, slow: false });
			},
			LoadedNext: ($) => {
				const { model } = $;
				if (!model.next) return model;
				const arrived = $.set(arrive(model, model.next));
				return model.slow ? arrived : arrived.viewTransition();
			},
			WaitedForNext: ($) => $.set({ ...$.model, slow: true }),
			AskedForAction: ($, { action, booking }) =>
				$.set({
					...$.model,
					asked: { action, booking, turn: ($.model.asked?.turn ?? 0) + 1, open: true }
				}),
			SavedAction: ($, { booking }) =>
				$.set({
					...$.model,
					saved: [...$.model.saved.filter(({ id }) => id !== booking.id), booking],
					asked: $.model.asked && { ...$.model.asked, open: false }
				}),
			ClosedAction: ($) =>
				$.set({ ...$.model, asked: $.model.asked && { ...$.model.asked, open: false } }),
			SettledAction: ($) => {
				const { place, listIsBefore, saved } = $.model;
				const { route } = place;
				const gone =
					route._tag === 'Booking' &&
					saved.some(({ id, status }) => id === route.params.id && status === 'removed');
				if (!gone) return $.model;
				return listIsBefore
					? $.run(Router.Back.make({}).pipe(Command.asNoop))
					: $.run(AppNavigation.Bookings.replace().pipe(Command.asNoop));
			}
		},
		subscriptions: ({ model: { place, next, slow } }) => [
			Router.subscription(AppRoute, (next ?? place).route, (route, { action, index }) =>
				AppMessage.ChangedRoute({ place: { route, index }, popped: action === 'pop' })
			),
			Router.prefetch(AppRoute, {
				Bookings: (route) => [Router.page(BookingsPage, { route, saved: [] })],
				Booking: ({ params: { id } }) => [
					Router.page(BookingPage, { id, saved: [], covered: false })
				],
				NotFound: () => []
			}),
			next && Router.unsettled,
			next &&
				!slow &&
				Subscription.make('slow', next.index, () =>
					Stream.fromEffect(Effect.as(Effect.sleep('250 millis'), AppMessage.WaitedForNext()))
				)
		],
		head: () => [Head.titleTemplate((title) => `${title} - ${TITLE}`), HtmlHead.lang('en')],
		view: (h, { place: { route }, slow, list, asked, saved }) => {
			const bookings = AppRoute.Bookings.href();
			const found = Option.getOrNull(AsyncResult.value(h.queries.booking));
			const onEmit = {
				Asked: ({
					action,
					booking
				}: {
					readonly action: BookingAction;
					readonly booking: BookingRow;
				}) => AppMessage.AskedForAction({ action, booking })
			};
			return Shell(h, {
				props: {
					title: TITLE,
					home: bookings,
					root: 'Admin',
					parents:
						route._tag === 'Booking' ? [{ label: 'Bookings', href: AppRoute.print(list) }] : [],
					page: AppRoute.match(route, {
						Bookings: () => 'Bookings',
						Booking: () => found?.code ?? 'Booking',
						NotFound: () => 'Page not found'
					}),
					slow,
					links: [{ label: 'Bookings', href: bookings, active: route._tag !== 'NotFound' }]
				},
				slots: {
					content: [
						route._tag === 'Bookings' &&
							BookingsPage(h, { key: AppRoute.printPath(route), props: { route, saved }, onEmit }),
						route._tag === 'Booking' &&
							BookingPage(h, {
								key: AppRoute.printPath(route),
								props: {
									id: route.params.id,
									saved,
									covered: asked?.open === true && asked.action === 'decline'
								},
								onEmit
							}),
						route._tag === 'NotFound' &&
							h.p.class('p-4 text-muted-foreground lg:p-6').children('This page does not exist.')
					],
					panel: BookingActionSurface(h, {
						props: { asked, docks: route._tag === 'Booking' },
						onEmit: {
							Saved: ({ booking }) => AppMessage.SavedAction({ booking }),
							Closed: () => AppMessage.ClosedAction(),
							Settled: () => AppMessage.SettledAction()
						}
					})
				}
			});
		}
	})
	.pipe(
		Component.provide(
			RunBookingAction.layer.pipe(Layer.provideMerge(BookingReads), Layer.provide(demo.layer))
		)
	);

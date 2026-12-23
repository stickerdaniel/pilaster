import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Option from 'effect/Option';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Head, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { Shell, Toaster, ToastProvider } from '#repo/ui';
import { BookingAction, RunBookingAction, SavedBooking } from './bookings/actions.ts';
import { Asked, BookingActionSurface } from './bookings/BookingAction.ts';
import { BookingForm } from './bookings/BookingForm.ts';
import { BookingPage } from './bookings/BookingPage.ts';
import { BookingsPage } from './bookings/BookingsPage.ts';
import { BookingReads, demo, ReadBooking } from './bookings/reads.ts';
import { SaveBooking } from './bookings/save.ts';
import { BookingRow, type BookingDetails } from './queries.ts';
import { AppRoute } from './routes.ts';

const TITLE = 'Admin Panel';
const titled = (title: string) => `${title} - ${TITLE}`;

const Place = Schema.Struct({ route: AppRoute, index: Schema.Int });
type Place = typeof Place.Type;

const Page = AppRoute.subset(['Bookings', 'Booking', 'NotFound']);
type Page = typeof Page.Type;

const AppModel = Schema.Struct({
	place: Place,
	page: Page,
	next: Schema.NullOr(Place),
	slow: Schema.Boolean,
	list: AppRoute.subset(['Bookings']),
	listIsBefore: Schema.Boolean,
	pageIsBefore: Schema.Boolean,
	closing: Schema.Boolean,
	asked: Schema.NullOr(Asked),
	saved: Schema.Array(SavedBooking),
	landings: Schema.Int
});
type AppModel = typeof AppModel.Type;

const AppMessage = UiSchema.TaggedEnum({
	ChangedRoute: { place: Place, popped: Schema.Boolean },
	LoadedNext: {},
	WaitedForNext: {},
	AskedForAction: { action: BookingAction, booking: BookingRow },
	OpenedForm: { bookingId: Schema.NullOr(Schema.String) },
	SavedAction: { booking: SavedBooking },
	SavedForm: { booking: SavedBooking, stays: Schema.Boolean },
	ClosedAction: {},
	ClosedForm: {},
	LeftForm: {},
	SettledAction: {},
	SettledForm: {}
});

const AppNavigation = Router.navigable(AppRoute);

const pageFor = (
	route: Place['route'],
	{ page, list }: { readonly page: Page | null; readonly list: AppModel['list'] }
): Page =>
	AppRoute.match(route, {
		Bookings: (route) => route,
		Booking: (route) => route,
		NotFound: (route) => route,
		NewBooking: () => list,
		EditBooking: ({ params }) => (page?._tag === 'Bookings' ? page : AppRoute.Booking({ params }))
	});

const bookingIn = (route: Place['route']) =>
	route._tag === 'Booking' || route._tag === 'EditBooking' ? route.params.id : undefined;

const isForm = ({ _tag }: Place['route']) => _tag === 'NewBooking' || _tag === 'EditBooking';

const samePage = (a: Page, b: Page) => AppRoute.printPath(a) === AppRoute.printPath(b);

const closed = (asked: AppModel['asked']) => asked && { ...asked, open: false };

const arrive = (model: AppModel, place: Place, behind: Page | null = model.page): AppModel => {
	const page = pageFor(place.route, { page: behind, list: model.list });
	const stays = samePage(page, model.page);
	const follows = place.index === model.place.index + 1;
	return {
		...model,
		place,
		page,
		next: null,
		slow: false,
		list: page._tag === 'Bookings' ? page : model.list,
		listIsBefore: stays ? model.listIsBefore : model.page._tag === 'Bookings' && follows,
		pageIsBefore: isForm(place.route) && stays && follows,
		closing: false,
		asked: stays && !isForm(place.route) ? model.asked : closed(model.asked)
	};
};

const formTitle = ({ _tag }: Place['route'], booking: BookingDetails | null) => {
	if (_tag === 'NewBooking') return 'New booking';
	return _tag === 'EditBooking' && booking && !booking.removed ? `Edit ${booking.code}` : null;
};

export const App = Html.component({
	name: 'App',
	props: Schema.Struct({ route: AppRoute }),
	model: AppModel,
	message: AppMessage,
	queries: {
		booking: {
			query: ReadBooking,
			args: ({ model: { place, next } }) => {
				const bookingId = bookingIn((next ?? place).route);
				return bookingId === undefined ? undefined : { input: { bookingId } };
			},
			dropPrevious: true,
			onChange: (result) => (AsyncResult.isInitial(result) ? undefined : AppMessage.LoadedNext())
		}
	}
})
	.make({
		init: ($) => {
			const { route } = $.props;
			const list = AppRoute.Bookings();
			return {
				place: { route, index: 0 },
				page: pageFor(route, { page: null, list }),
				next: null,
				slow: false,
				list,
				listIsBefore: false,
				pageIsBefore: false,
				closing: false,
				asked: null,
				saved: [],
				landings: 0
			};
		},
		update: {
			ChangedRoute: ($, { place, popped }) => {
				const { model } = $;
				const bookingId = bookingIn(place.route);
				const waits =
					!popped && bookingId !== undefined && bookingId !== bookingIn(model.place.route);
				if (waits) return $.set({ ...model, next: place, slow: false });
				const arrived = arrive(model, place);
				return samePage(arrived.page, model.page) ? arrived : $.set(arrived).viewTransition();
			},
			LoadedNext: ($) => {
				const { model } = $;
				if (!model.next) return model;
				const found = Option.getOrNull(AsyncResult.value($.queries.booking));
				const arrived = arrive(model, model.next, found && !found.removed ? model.page : null);
				return model.slow || samePage(arrived.page, model.page)
					? arrived
					: $.set(arrived).viewTransition();
			},
			WaitedForNext: ($) => $.set({ ...$.model, slow: true }),
			AskedForAction: ($, { action, booking }) =>
				$.set({
					...$.model,
					asked: { action, booking, turn: ($.model.asked?.turn ?? 0) + 1, open: true }
				}),
			OpenedForm: ($, { bookingId }) =>
				$.run(
					(bookingId === null
						? AppNavigation.NewBooking.push()
						: AppNavigation.EditBooking.push({ params: { id: bookingId } })
					).pipe(Command.asNoop)
				),
			SavedAction: ($, { booking }) =>
				$.set({
					...$.model,
					saved: [...$.model.saved, booking],
					asked: closed($.model.asked),
					landings: $.model.landings + ($.model.page._tag === 'Booking' ? 1 : 0)
				}),
			SavedForm: ($, { booking, stays }) =>
				$.set({ ...$.model, saved: [...$.model.saved, booking], closing: !stays }),
			ClosedAction: ($) => $.set({ ...$.model, asked: closed($.model.asked) }),
			ClosedForm: ($) => $.set({ ...$.model, closing: true }),
			LeftForm: ($) => {
				const { pageIsBefore, page } = $.model;
				const leave = pageIsBefore ? Router.Back.make({}) : Router.replace(AppRoute, page);
				return $.run(leave.pipe(Command.asNoop));
			},
			SettledForm: ($) => $.set({ ...$.model, landings: $.model.landings + 1 }),
			SettledAction: ($) => {
				const { page, listIsBefore, saved } = $.model;
				const gone =
					page._tag === 'Booking' &&
					saved.some(({ id, change }) => id === page.params.id && change.status === 'removed');
				if (!gone) return $.model;
				return listIsBefore
					? $.run(Router.Back.make({}).pipe(Command.asNoop))
					: $.run(AppNavigation.Bookings.replace().pipe(Command.asNoop));
			}
		},
		subscriptions: ({ model: { place, next, slow, closing } }) => [
			Router.subscription(AppRoute, (next ?? place).route, (route, { action, index }) =>
				AppMessage.ChangedRoute({ place: { route, index }, popped: action === 'pop' })
			),
			Router.prefetch(AppRoute, {
				Bookings: (route) => [Router.page(BookingsPage, { route, saved: [], landings: 0 })],
				Booking: ({ params: { id } }) => [
					Router.page(BookingPage, { id, saved: [], covered: false, landings: 0 })
				],
				NewBooking: () => [],
				EditBooking: () => [],
				NotFound: () => []
			}),
			closing &&
				Subscription.make('closing', place.index, () => Stream.succeed(AppMessage.LeftForm())),
			next && Router.unsettled,
			next &&
				!slow &&
				Subscription.make('slow', next.index, () =>
					Stream.fromEffect(Effect.as(Effect.sleep('250 millis'), AppMessage.WaitedForNext()))
				)
		],
		head: ({ model: { place }, queries: { booking } }) => {
			const form = formTitle(place.route, Option.getOrNull(AsyncResult.value(booking)));
			return [
				Head.titleTemplate(titled),
				HtmlHead.lang('en'),
				...(form === null ? [] : [Head.reduce(() => ({ title: titled(form) }))])
			];
		},
		view: (h, { place, page, slow, list, asked, saved, landings, closing }) => {
			const bookings = AppRoute.Bookings.href();
			const found = Option.getOrNull(AsyncResult.value(h.queries.booking));
			const edited = place.route._tag === 'EditBooking' ? found : null;
			const editing = !closing && (place.route._tag === 'NewBooking' || edited !== null);
			const onEmit = {
				Asked: ({
					action,
					booking
				}: {
					readonly action: BookingAction;
					readonly booking: BookingRow;
				}) => AppMessage.AskedForAction({ action, booking }),
				OpenedForm: ({ bookingId }: { readonly bookingId: string | null }) =>
					AppMessage.OpenedForm({ bookingId })
			};
			const docks = page._tag === 'Booking';
			const shell = () =>
				Shell(h, {
					props: {
						title: TITLE,
						home: bookings,
						root: 'Admin',
						parents: docks ? [{ label: 'Bookings', href: AppRoute.print(list) }] : [],
						page: Page.match(page, {
							Bookings: () => 'Bookings',
							Booking: () => found?.code ?? 'Booking',
							NotFound: () => 'Page not found'
						}),
						slow,
						links: [{ label: 'Bookings', href: bookings, active: page._tag !== 'NotFound' }]
					},
					slots: {
						content: [
							page._tag === 'Bookings' &&
								BookingsPage(h, {
									key: AppRoute.printPath(page),
									props: { route: page, saved, landings },
									onEmit
								}),
							page._tag === 'Booking' &&
								BookingPage(h, {
									key: AppRoute.printPath(page),
									props: {
										id: page.params.id,
										saved,
										covered: editing || (asked?.open === true && asked.action === 'decline'),
										landings
									},
									onEmit
								}),
							page._tag === 'NotFound' &&
								h.p.class('p-4 text-muted-foreground lg:p-6').children('This page does not exist.')
						],
						panel: [
							BookingActionSurface(h, {
								key: 'action',
								props: { asked, docks },
								onEmit: {
									Saved: ({ booking }) => AppMessage.SavedAction({ booking }),
									Closed: () => AppMessage.ClosedAction(),
									Settled: () => AppMessage.SettledAction()
								}
							}),
							BookingForm(h, {
								key: 'form',
								props: { open: editing, booking: edited, docks },
								onEmit: {
									Saved: ({ booking, stays }) => AppMessage.SavedForm({ booking, stays }),
									Closed: () => AppMessage.ClosedForm(),
									Settled: () => AppMessage.SettledForm()
								}
							})
						]
					}
				});
			return ToastProvider(h, {
				view: (toaster) => h.div.class('contents').children(shell(), Toaster(h, toaster))
			});
		}
	})
	.pipe(
		Component.provide(
			Layer.merge(RunBookingAction.layer, SaveBooking.layer).pipe(
				Layer.provideMerge(BookingReads),
				Layer.provide(demo.layer)
			)
		)
	);

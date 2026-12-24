import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Option from 'effect/Option';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Component, Head, type Query, Router, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlHead } from 'effect/ui/html';
import { Shell, SignedInApp, SignOut, Toaster, ToastProvider } from '#repo/ui';
import { BookingAction, isOpen, SavedBooking } from './bookings/actions.ts';
import { Asked, BookingActionSurface } from './bookings/BookingAction.ts';
import { BookingForm } from './bookings/BookingForm.ts';
import { BookingPage } from './bookings/BookingPage.ts';
import { BookingsPage } from './bookings/BookingsPage.ts';
import { bookings, readsFor, shownIn, type ShownBooking } from './bookings/reads.ts';
import { initialsOf } from './bookings/format.ts';
import { personWith, ROLES } from './ChoosePerson.ts';
import { BookingRow } from './queries.ts';
import { AppRoute, HOME } from './routes.ts';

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
	formOpen: Schema.Boolean,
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
	ShownForm: {},
	SavedAction: { booking: SavedBooking },
	SavedForm: { booking: SavedBooking, stays: Schema.Boolean },
	ClosedAction: {},
	ClosedForm: {},
	ReleasedForm: {},
	RefusedForm: {},
	Settled: {}
});

const createIn = (available: Query.Result<typeof bookings.ReadAvailable>) =>
	Option.getOrUndefined(AsyncResult.value(available))?.Create._tag;

const mayOpen = (
	{ route, next }: { readonly route: Place['route']; readonly next: Place | null },
	booking: ShownBooking | null,
	available: Query.Result<typeof bookings.ReadAvailable>
) => {
	if (next) return false;
	if (route._tag === 'NewBooking') return createIn(available) === 'Open';
	return (
		route._tag === 'EditBooking' && booking !== null && !booking.removed && isOpen(booking, 'Edit')
	);
};

const isGone = (result: Query.Result<typeof bookings.ReadRecord>) =>
	Option.contains(AsyncResult.value(result), null);

const AppNavigation = Router.navigable(AppRoute);
const leaveSession = SignOut.make();

const pageFor = (
	route: Place['route'],
	{ page, list }: { readonly page: Page | null; readonly list: AppModel['list'] }
): Page =>
	AppRoute.match(route, {
		Bookings: (route) => route,
		Booking: (route) => route,
		NotFound: (route) => route,
		NewBooking: () => list,
		SignOut: () => page ?? list,
		EditBooking: ({ params }) => (page?._tag === 'Bookings' ? page : AppRoute.Booking({ params }))
	});

const bookingIn = (route: Place['route']) =>
	route._tag === 'Booking' || route._tag === 'EditBooking' ? route.params.id : undefined;

const isForm = ({ _tag }: Place['route']) => _tag === 'NewBooking' || _tag === 'EditBooking';

const samePlace = (a: Place['route'], b: Place['route']) =>
	AppRoute.printPath(a) === AppRoute.printPath(b);

const closed = (asked: AppModel['asked']) => asked && { ...asked, open: false };

const arrive = (model: AppModel, place: Place, behind: Page | null = model.page): AppModel => {
	const page = pageFor(place.route, { page: behind, list: model.list });
	const stays = samePlace(page, model.page);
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
		formOpen: model.formOpen && samePlace(place.route, model.place.route),
		closing: false,
		asked: stays && !isForm(place.route) ? model.asked : closed(model.asked)
	};
};

const formTitle = ({ _tag }: Place['route'], booking: ShownBooking | null) => {
	if (_tag === 'NewBooking') return 'New booking';
	return _tag === 'EditBooking' && booking && !booking.removed ? `Edit ${booking.code}` : null;
};

export const App = Html.component({
	name: 'App',
	props: SignedInApp.props,
	model: AppModel,
	message: AppMessage,
	queries: {
		booking: {
			query: bookings.ReadRecord,
			args: ({ model: { place, next } }) => {
				const bookingId = bookingIn((next ?? place).route);
				return bookingId === undefined ? undefined : { id: bookingId };
			},
			dropPrevious: true,
			onChange: (result) => (AsyncResult.isInitial(result) ? undefined : AppMessage.LoadedNext())
		},
		available: { query: bookings.ReadAvailable, args: () => ({}) }
	}
})
	.make({
		init: ($) => {
			const route = Option.getOrElse(AppRoute.parse($.props.url), () => AppRoute.Bookings());
			const list = AppRoute.Bookings();
			const model = {
				place: { route, index: 0 },
				page: pageFor(route, { page: null, list }),
				next: null,
				slow: false,
				list,
				listIsBefore: false,
				pageIsBefore: false,
				formOpen: false,
				closing: false,
				asked: null,
				saved: [],
				landings: 0
			};
			return route._tag === 'SignOut' ? $.set(model).run(leaveSession) : model;
		},
		update: {
			ChangedRoute: ($, { place, popped }) => {
				const { model } = $;
				if (place.route._tag === 'SignOut') return $.run(leaveSession);
				const bookingId = bookingIn(place.route);
				const waits =
					!popped && bookingId !== undefined && bookingId !== bookingIn(model.place.route);
				if (waits) return $.set({ ...model, next: place, slow: false });
				const arrived = arrive(model, place);
				return samePlace(arrived.page, model.page) ? arrived : $.set(arrived).viewTransition();
			},
			LoadedNext: ($) => {
				const { model } = $;
				if (!model.next) return model;
				const found = shownIn($.queries.booking);
				const arrived = arrive(model, model.next, found && !found.removed ? model.page : null);
				return model.slow || samePlace(arrived.page, model.page)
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
			ShownForm: ($) => $.set({ ...$.model, formOpen: true }),
			SavedAction: ($, { booking }) =>
				$.set({
					...$.model,
					saved: [...$.model.saved, booking],
					asked: closed($.model.asked)
				}),
			SavedForm: ($, { booking, stays }) =>
				$.set({ ...$.model, saved: [...$.model.saved, booking], closing: !stays }),
			ClosedAction: ($) => $.set({ ...$.model, asked: closed($.model.asked) }),
			ClosedForm: ($) => $.set({ ...$.model, closing: true }),
			ReleasedForm: ($) => {
				const { closing, pageIsBefore, page, list } = $.model;
				if (!closing) return $.model;
				const gone = page._tag === 'Booking' && isGone($.queries.booking);
				const leave =
					pageIsBefore && !gone
						? Router.Back.make({})
						: Router.replace(AppRoute, gone ? list : page);
				return $.run(leave.pipe(Command.asNoop));
			},
			RefusedForm: ($) => $.run(Router.replace(AppRoute, $.model.page).pipe(Command.asNoop)),
			Settled: ($) => {
				const { place, page, listIsBefore, saved, landings } = $.model;
				const gone =
					place.route._tag === 'Booking' &&
					page._tag === 'Booking' &&
					(isGone($.queries.booking) ||
						saved.some(({ id, change }) => id === page.params.id && change.status === 'removed'));
				if (!gone) return $.set({ ...$.model, landings: landings + 1 });
				return listIsBefore
					? $.run(Router.Back.make({}).pipe(Command.asNoop))
					: $.run(AppNavigation.Bookings.replace().pipe(Command.asNoop));
			}
		},
		subscriptions: ({ model: { place, next, slow, formOpen, closing }, queries }) => [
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
				SignOut: () => [],
				NotFound: () => []
			}),
			!formOpen &&
				!closing &&
				mayOpen({ route: place.route, next }, shownIn(queries.booking), queries.available) &&
				Subscription.make('shown', [], () => Stream.succeed(AppMessage.ShownForm())),
			place.route._tag === 'NewBooking' &&
				!formOpen &&
				!closing &&
				createIn(queries.available) === 'Absent' &&
				Subscription.make('refused', [], () => Stream.succeed(AppMessage.RefusedForm())),
			next && Router.unsettled,
			next &&
				!slow &&
				Subscription.make('slow', next.index, () =>
					Stream.fromEffect(Effect.as(Effect.sleep('250 millis'), AppMessage.WaitedForNext()))
				)
		],
		head: ({ model: { place }, queries: { booking } }) => {
			const form = formTitle(place.route, shownIn(booking));
			return [
				Head.titleTemplate(titled),
				HtmlHead.lang('en'),
				...(form === null ? [] : [Head.reduce(() => ({ title: titled(form) }))])
			];
		},
		view: (h, { place, page, next, slow, list, asked, saved, landings, formOpen, closing }) => {
			const found = shownIn(h.queries.booking);
			const edited = place.route._tag === 'EditBooking' ? found : null;
			const editing =
				!closing &&
				next === null &&
				(formOpen || mayOpen({ route: place.route, next }, found, h.queries.available));
			const person = personWith(h.props.person);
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
						home: HOME,
						root: 'Admin',
						parents: docks ? [{ label: 'Bookings', href: AppRoute.print(list) }] : [],
						page: Page.match(page, {
							Bookings: () => 'Bookings',
							Booking: () => found?.code ?? 'Booking',
							NotFound: () => 'Page not found'
						}),
						slow,
						links: [{ label: 'Bookings', href: HOME, active: page._tag !== 'NotFound' }],
						account: {
							name: person?.name ?? h.props.person,
							detail: person ? ROLES[person.role].name : '',
							initials: initialsOf(person?.name ?? ''),
							signOut: AppRoute.SignOut.href()
						}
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
										covered: editing || (asked?.open === true && asked.action === 'Decline'),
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
									Settled: () => AppMessage.Settled()
								}
							}),
							BookingForm(h, {
								key: 'form',
								props: { open: editing, booking: edited, docks },
								onEmit: {
									Saved: ({ booking, stays }) => AppMessage.SavedForm({ booking, stays }),
									Closed: () => AppMessage.ClosedForm(),
									Released: () => AppMessage.ReleasedForm(),
									Settled: () => AppMessage.Settled()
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
		Component.provide(({ person }: typeof SignedInApp.props.Type) =>
			Layer.merge(readsFor(person), SignOut.layer)
		)
	);

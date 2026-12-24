import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Route } from 'effect/ui';
import { BookingStatus } from './booking.ts';
import { PageSize } from './queries.ts';

export const BookingSort = Schema.Literals(['start.asc', 'start.desc', 'end.asc', 'end.desc']);

const routes = {
	Bookings: Route.make('/bookings', {
		search: {
			search: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
			status: Schema.optional(BookingStatus),
			sort: BookingSort.pipe(Schema.withDecodingDefaultKey(Effect.succeed('start.asc' as const))),
			page: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
				Schema.withDecodingDefaultKey(Effect.succeed(1))
			),
			page_size: PageSize.pipe(Schema.withDecodingDefaultKey(Effect.succeed(25 as const))),
			cursor: Schema.optional(Schema.String)
		}
	}),
	NewBooking: Route.make('/bookings/new'),
	Booking: Route.make('/bookings/:id', { params: { id: Schema.String } }),
	EditBooking: Route.make('/bookings/:id/edit', { params: { id: Schema.String } }),
	SignOut: Route.make('/sign-out'),
	NotFound: Route.make('/*')
};

export const AppRoute = Route.union(
	routes,
	Route.redirect('/', () => Route.union(routes).Bookings())
);

export const HOME = AppRoute.Bookings.href();

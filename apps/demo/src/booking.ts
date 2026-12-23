import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { ActingPerson, CurrentPerson } from './acting.ts';

export const BookingStatus = Schema.Literals(['requested', 'confirmed', 'declined', 'canceled']);
export type BookingStatus = typeof BookingStatus.Type;

export const Booking = Schema.Struct({
	id: Schema.String,
	code: Schema.String,
	roomId: Schema.String,
	personId: Schema.String,
	teamId: Schema.String,
	reason: Schema.String,
	status: BookingStatus,
	start: Schema.Int,
	end: Schema.Int
});
export type Booking = typeof Booking.Type;

const snapshot = { booking: Booking, by: Schema.String };

export class BookingSubmitted extends Domain.Event('BookingSubmitted', snapshot) {}
class BookingChanged extends Domain.Event('BookingChanged', snapshot) {}
export class BookingConfirmed extends Domain.Event('BookingConfirmed', snapshot) {}
export class BookingDeclined extends Domain.Event('BookingDeclined', {
	...snapshot,
	message: Schema.String
}) {}
export class BookingCanceled extends Domain.Event('BookingCanceled', snapshot) {}
class BookingRemoved extends Domain.Event('BookingRemoved', snapshot) {}

export const bookingEvents = [
	BookingSubmitted,
	BookingChanged,
	BookingConfirmed,
	BookingDeclined,
	BookingCanceled,
	BookingRemoved
] as const;

class BookingMissing extends Domain.Rejection('BookingMissing') {}
class StatusRefused extends Domain.Rejection('StatusRefused', { status: BookingStatus }) {}
class EndNotAfterStart extends Domain.Rejection('EndNotAfterStart') {}
class RoomOccupied extends Domain.Rejection('RoomOccupied', {
	start: Schema.Int,
	end: Schema.Int
}) {}

const address = { bookingId: Schema.String, roomId: Schema.String };
const details = {
	...address,
	personId: Schema.String,
	teamId: Schema.String,
	reason: Schema.String,
	start: Schema.Int,
	end: Schema.Int
};

class SubmitBooking extends Domain.Command('SubmitBooking', {
	middleware: [ActingPerson],
	input: details,
	events: [BookingSubmitted],
	rejects: [EndNotAfterStart, RoomOccupied]
}) {}

class ChangeBooking extends Domain.Command('ChangeBooking', {
	middleware: [ActingPerson],
	input: details,
	events: [BookingChanged],
	rejects: [BookingMissing, EndNotAfterStart, RoomOccupied]
}) {}

class ConfirmBooking extends Domain.Command('ConfirmBooking', {
	middleware: [ActingPerson],
	input: address,
	events: [BookingConfirmed],
	rejects: [BookingMissing, StatusRefused]
}) {}

class DeclineBooking extends Domain.Command('DeclineBooking', {
	middleware: [ActingPerson],
	input: { ...address, message: Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty()) },
	events: [BookingDeclined],
	rejects: [BookingMissing, StatusRefused]
}) {}

class CancelBooking extends Domain.Command('CancelBooking', {
	middleware: [ActingPerson],
	input: address,
	events: [BookingCanceled],
	rejects: [BookingMissing, StatusRefused]
}) {}

class RemoveBooking extends Domain.Command('RemoveBooking', {
	middleware: [ActingPerson],
	input: address,
	events: [BookingRemoved],
	rejects: [BookingMissing]
}) {}

const Bookings = Schema.Record(Schema.String, Booking);
type Bookings = typeof Bookings.Type;

export const occupies = ({ status }: Booking) => status === 'requested' || status === 'confirmed';

const checkPeriod = Effect.fn(function* (
	others: readonly Booking[],
	{ start, end }: { readonly start: number; readonly end: number }
) {
	if (end <= start) return yield* new EndNotAfterStart();
	const occupant = others.find(
		(other) => occupies(other) && other.start < end && start < other.end
	);
	if (occupant) return yield* new RoomOccupied({ start: occupant.start, end: occupant.end });
});

const move = Effect.fn(function* (
	bookings: Bookings,
	bookingId: string,
	from: BookingStatus,
	status: BookingStatus
) {
	const booking = bookings[bookingId];
	if (!booking) return yield* new BookingMissing();
	if (booking.status !== from) return yield* new StatusRefused({ status: booking.status });
	const { id: by } = yield* CurrentPerson;
	return { booking: { ...booking, status }, by };
});

const put = (bookings: Bookings, { booking }: { readonly booking: Booking }) => ({
	...bookings,
	[booking.id]: booking
});

export class RoomCalendar extends Domain.Aggregate('RoomCalendar', {
	id: Schema.String,
	state: Bookings,
	initial: {},
	commands: [
		SubmitBooking,
		ChangeBooking,
		ConfirmBooking,
		DeclineBooking,
		CancelBooking,
		RemoveBooking
	],
	keyOf: ({ roomId }) => roomId,
	decide: {
		SubmitBooking: Effect.fn(function* (
			bookings,
			{ bookingId, roomId, personId, teamId, reason, start, end }
		) {
			yield* checkPeriod(Object.values(bookings), { start, end });
			const { id: by } = yield* CurrentPerson;
			return [
				new BookingSubmitted({
					booking: {
						id: bookingId,
						code: `BK-${bookingId.slice(0, 8)}`,
						status: 'requested',
						roomId,
						personId,
						teamId,
						reason,
						start,
						end
					},
					by
				})
			];
		}),
		ChangeBooking: Effect.fn(function* (
			bookings,
			{ bookingId, personId, teamId, reason, start, end }
		) {
			const booking = bookings[bookingId];
			if (!booking) return yield* new BookingMissing();
			const others = Object.values(bookings).filter(({ id }) => id !== bookingId);
			yield* checkPeriod(occupies(booking) ? others : [], { start, end });
			const { id: by } = yield* CurrentPerson;
			return [
				new BookingChanged({ booking: { ...booking, personId, teamId, reason, start, end }, by })
			];
		}),
		ConfirmBooking: (bookings, { bookingId }) =>
			Effect.map(move(bookings, bookingId, 'requested', 'confirmed'), (moved) => [
				new BookingConfirmed(moved)
			]),
		DeclineBooking: (bookings, { bookingId, message }) =>
			Effect.map(move(bookings, bookingId, 'requested', 'declined'), (moved) => [
				new BookingDeclined({ ...moved, message })
			]),
		CancelBooking: (bookings, { bookingId }) =>
			Effect.map(move(bookings, bookingId, 'confirmed', 'canceled'), (moved) => [
				new BookingCanceled(moved)
			]),
		RemoveBooking: Effect.fn(function* (bookings, { bookingId }) {
			const booking = bookings[bookingId];
			if (!booking) return yield* new BookingMissing();
			const { id: by } = yield* CurrentPerson;
			return [new BookingRemoved({ booking, by })];
		})
	},
	evolve: {
		BookingSubmitted: put,
		BookingChanged: put,
		BookingConfirmed: put,
		BookingDeclined: put,
		BookingCanceled: put,
		BookingRemoved: (bookings, { booking }) =>
			Object.fromEntries(Object.entries(bookings).filter(([id]) => id !== booking.id))
	}
}) {}

export class BookingDetail extends Domain.View('BookingDetail', {
	from: [RoomCalendar],
	key: Schema.String,
	keyOf: { RoomCalendar: ({ event }) => event.booking.id },
	state: Schema.NullOr(Booking),
	initial: null,
	evolve: {
		RoomCalendar: (_, event) => (event._tag === 'BookingRemoved' ? null : event.booking)
	}
}) {}

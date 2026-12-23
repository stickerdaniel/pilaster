import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';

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

const snapshot = { booking: Booking };

export class BookingSubmitted extends Domain.Event('BookingSubmitted', snapshot) {}
class BookingChanged extends Domain.Event('BookingChanged', snapshot) {}
export class BookingConfirmed extends Domain.Event('BookingConfirmed', snapshot) {}
export class BookingDeclined extends Domain.Event('BookingDeclined', snapshot) {}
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
	input: details,
	events: [BookingSubmitted],
	rejects: [EndNotAfterStart, RoomOccupied]
}) {}

class ChangeBooking extends Domain.Command('ChangeBooking', {
	input: details,
	events: [BookingChanged],
	rejects: [BookingMissing, EndNotAfterStart, RoomOccupied]
}) {}

class ConfirmBooking extends Domain.Command('ConfirmBooking', {
	input: address,
	events: [BookingConfirmed],
	rejects: [BookingMissing, StatusRefused]
}) {}

class DeclineBooking extends Domain.Command('DeclineBooking', {
	input: address,
	events: [BookingDeclined],
	rejects: [BookingMissing, StatusRefused]
}) {}

class CancelBooking extends Domain.Command('CancelBooking', {
	input: address,
	events: [BookingCanceled],
	rejects: [BookingMissing, StatusRefused]
}) {}

class RemoveBooking extends Domain.Command('RemoveBooking', {
	input: address,
	events: [BookingRemoved],
	rejects: [BookingMissing]
}) {}

const Bookings = Schema.Record(Schema.String, Booking);
type Bookings = typeof Bookings.Type;

export const occupies = ({ status }: Booking) => status === 'requested' || status === 'confirmed';

const periodRefusal = (
	others: readonly Booking[],
	{ start, end }: { readonly start: number; readonly end: number }
) => {
	if (end <= start) return new EndNotAfterStart();
	const occupant = others.find(
		(other) => occupies(other) && other.start < end && start < other.end
	);
	return occupant && new RoomOccupied({ start: occupant.start, end: occupant.end });
};

const move = (
	bookings: Bookings,
	bookingId: string,
	from: BookingStatus,
	status: BookingStatus
): Booking | BookingMissing | StatusRefused => {
	const booking = bookings[bookingId];
	if (!booking) return new BookingMissing();
	return booking.status === from
		? { ...booking, status }
		: new StatusRefused({ status: booking.status });
};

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
		SubmitBooking: (bookings, { bookingId, roomId, personId, teamId, reason, start, end }) =>
			periodRefusal(Object.values(bookings), { start, end }) ?? [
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
					}
				})
			],
		ChangeBooking: (bookings, { bookingId, personId, teamId, reason, start, end }) => {
			const booking = bookings[bookingId];
			if (!booking) return new BookingMissing();
			const others = Object.values(bookings).filter(({ id }) => id !== bookingId);
			return (
				periodRefusal(occupies(booking) ? others : [], { start, end }) ?? [
					new BookingChanged({ booking: { ...booking, personId, teamId, reason, start, end } })
				]
			);
		},
		ConfirmBooking: (bookings, { bookingId }) => {
			const booking = move(bookings, bookingId, 'requested', 'confirmed');
			return '_tag' in booking ? booking : [new BookingConfirmed({ booking })];
		},
		DeclineBooking: (bookings, { bookingId }) => {
			const booking = move(bookings, bookingId, 'requested', 'declined');
			return '_tag' in booking ? booking : [new BookingDeclined({ booking })];
		},
		CancelBooking: (bookings, { bookingId }) => {
			const booking = move(bookings, bookingId, 'confirmed', 'canceled');
			return '_tag' in booking ? booking : [new BookingCanceled({ booking })];
		},
		RemoveBooking: (bookings, { bookingId }) => {
			const booking = bookings[bookingId];
			return booking ? [new BookingRemoved({ booking })] : new BookingMissing();
		}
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

import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { availableAfter } from '#repo/core';
import { BookingStatus } from '../booking.ts';
import { BookingRow } from '../queries.ts';
import { Bookings } from './Bookings.ts';

export const BookingAction = Schema.Literals(['Confirm', 'Decline', 'Cancel', 'Remove']);
export type BookingAction = typeof BookingAction.Type;

export const BookingState = Schema.Literals([...BookingStatus.literals, 'removed']);
export type BookingState = typeof BookingState.Type;

const [Confirm, Decline, Cancel, Remove] = Bookings.actions;
export const ACTIONS = { Confirm, Decline, Cancel, Remove } as const;

export const stateAfter = (action: BookingAction): BookingState =>
	ACTIONS[action].sets.status ?? 'removed';

type Offering = Pick<BookingRow, 'available'>;

export const isOpen = ({ available }: Offering, action: keyof Offering['available']) =>
	available[action]._tag === 'Open';

export const mainActionsOf = (booking: Offering) =>
	BookingAction.literals.filter((action) => !ACTIONS[action].removes && isOpen(booking, action));

export const SavedBooking = Schema.Struct({
	id: Schema.String,
	at: Schema.Number,
	change: Schema.Struct(
		Struct.map(
			{ ...Struct.omit(BookingRow.fields, ['available']), status: BookingState },
			Schema.optionalKey
		)
	)
});
export type SavedBooking = typeof SavedBooking.Type;

export const applySaved = <B extends BookingRow>(booking: B, saved: readonly SavedBooking[]) => {
	const changes = saved.filter(({ id }) => id === booking.id);
	if (changes.length === 0) return booking;
	const { status, ...changed } = changes.reduce<
		Omit<B, 'status'> & { readonly status: BookingState }
	>((earlier, { change }) => ({ ...earlier, ...change }), booking);
	if (status === 'removed') return { ...changed, status };
	const record = { ...changed, status };
	return { ...record, available: availableAfter(Bookings, booking.available, record) };
};

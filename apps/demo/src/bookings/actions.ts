import { NewCommandId } from '@alchemy.run/domain/EffectUI';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Command, UiSchema } from 'effect/ui';
import { untilAnswered } from '#repo/ui';
import { BookingStatus } from '../booking.ts';
import { BookingRow, type BookingDetails } from '../queries.ts';
import { momentOf, period } from './format.ts';
import { bookingReads, demo, ReadBooking } from './reads.ts';

export const BookingAction = Schema.Literals(['confirm', 'decline', 'cancel', 'remove']);
export type BookingAction = typeof BookingAction.Type;

export const BookingState = Schema.Literals([...BookingStatus.literals, 'removed']);
export type BookingState = typeof BookingState.Type;

const lossOf = ({ person, room, start, end }: BookingRow) =>
	`${person} loses ${room} on ${period(start, end)}.`;

export const ACTIONS: Readonly<
	Record<
		BookingAction,
		{
			readonly label: string;
			readonly submit: string;
			readonly dismiss: string;
			readonly shape: 'dialog' | 'panel';
			readonly danger: boolean;
			readonly status: BookingState;
			readonly text: (booking: BookingRow) => string;
		}
	>
> = {
	confirm: {
		label: 'Confirm',
		submit: 'Confirm booking',
		dismiss: 'Cancel',
		shape: 'dialog',
		danger: false,
		status: 'confirmed',
		text: ({ room, team, start, end }) =>
			`${room} is then booked for ${team} on ${period(start, end)}.`
	},
	decline: {
		label: 'Decline',
		submit: 'Decline booking',
		dismiss: 'Cancel',
		shape: 'panel',
		danger: false,
		status: 'declined',
		text: ({ room, start, end }) =>
			`Declining frees ${room} on ${period(start, end)}. The reason appears in the history of the booking.`
	},
	cancel: {
		label: 'Cancel booking',
		submit: 'Cancel booking',
		dismiss: 'Keep booking',
		shape: 'dialog',
		danger: true,
		status: 'canceled',
		text: (booking) => `${lossOf(booking)} Others can book that time again.`
	},
	remove: {
		label: 'Remove',
		submit: 'Remove booking',
		dismiss: 'Keep booking',
		shape: 'dialog',
		danger: true,
		status: 'removed',
		text: ({ code, person, room, start, end }) =>
			`${code} leaves the list for good: the booking of ${person} for ${room} on ${period(start, end)}, with its reason. You cannot undo this.`
	}
};

const OFFERED: Readonly<Record<BookingStatus, readonly BookingAction[]>> = {
	requested: ['confirm', 'decline'],
	confirmed: ['cancel'],
	declined: [],
	canceled: []
};

export const mainActionsOf = ({ status }: Pick<BookingRow, 'status'>) => OFFERED[status];

export const SavedBooking = Schema.Struct({
	id: Schema.String,
	at: Schema.Number,
	change: Schema.Struct(
		Struct.map(
			{ ...BookingRow.fields, status: BookingState, reason: Schema.String },
			Schema.optionalKey
		)
	)
});
export type SavedBooking = typeof SavedBooking.Type;

export const applySaved = <B extends BookingRow>(booking: B, saved: readonly SavedBooking[]) =>
	saved.reduce<Omit<B, 'status'> & { readonly status: BookingState }>(
		(earlier, { id, change }) => (id === booking.id ? { ...earlier, ...change } : earlier),
		booking
	);

const RULES: Readonly<Record<BookingState, string>> = {
	requested: 'A requested booking can be confirmed or declined.',
	confirmed: 'A confirmed booking can only be canceled.',
	declined: 'A declined booking stays declined.',
	canceled: 'A canceled booking stays canceled.',
	removed: 'A removed booking cannot be changed.'
};

export const refusalOf = (
	status: BookingState,
	record: BookingDetails | null | undefined,
	now: number
) => {
	const entry = record?.history.find(({ event }) => event === status);
	const cause = entry && `${entry.person} ${status} it ${momentOf(entry.at, now)}. `;
	return `${cause ?? ''}${RULES[status]}`;
};

export const Answer = UiSchema.TaggedEnum({
	Saved: { at: Schema.Number },
	Refused: { status: BookingState, reason: Schema.String },
	Unanswered: { commandId: Schema.String }
});

export class RunBookingAction extends Command.Service<RunBookingAction>()(
	'bookings/RunBookingAction',
	{
		args: {
			action: BookingAction,
			bookingId: Schema.String,
			roomId: Schema.String,
			message: Schema.String,
			commandId: Schema.NullOr(Schema.String)
		},
		success: Answer,
		invalidates: () => bookingReads
	}
) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const confirm = yield* demo.ConfirmBooking;
			const decline = yield* demo.DeclineBooking;
			const cancel = yield* demo.CancelBooking;
			const remove = yield* demo.RemoveBooking;
			const read = yield* ReadBooking;
			const newCommandId = yield* NewCommandId;
			return Effect.fn(function* ({ action, bookingId, roomId, message, commandId: earlier }) {
				const commandId = earlier ?? (yield* newCommandId);
				const args = { input: { bookingId, roomId }, commandId };
				const send = {
					confirm: () => confirm(args),
					decline: () => decline({ ...args, input: { ...args.input, message } }),
					cancel: () => cancel(args),
					remove: () => remove(args)
				}[action];
				const sent = yield* Effect.result(untilAnswered(Effect.suspend(send)));
				const now = yield* Clock.currentTimeMillis;
				if (sent._tag === 'Success') return Answer.Saved({ at: now });
				if (sent.failure._tag !== 'Rejected') return Answer.Unanswered({ commandId });
				const { rejection } = sent.failure;
				const status = rejection._tag === 'StatusRefused' ? rejection.status : 'removed';
				const record = yield* Effect.orElseSucceed(
					Effect.timeout(read({ input: { bookingId } }), '5 seconds'),
					() => null
				);
				return Answer.Refused({ status, reason: refusalOf(status, record, now) });
			});
		})
	);
}

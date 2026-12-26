import * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { refersTo } from '#repo/core';
import { ReferenceRefused } from '#repo/source-domain';
import { acting, ActingPerson, CurrentPerson, MayCreate, sees } from './acting.ts';
import { Actor, Person, Room, Team } from './directory.ts';
import { Records } from './records.ts';
import { RoomRecord } from './room.ts';

export const BookingStatus = Schema.Literals(['requested', 'confirmed', 'declined', 'canceled']);
export type BookingStatus = typeof BookingStatus.Type;

const Reason = Schema.String.check(Schema.isMaxLength(500));

export const Booking = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	code: Schema.String.annotate({
		admin: { help: 'Leave empty to get the next free code.' }
	}),
	roomId: Schema.String.pipe(refersTo(() => Room)),
	personId: Schema.String.annotate({ admin: { as: 'person' } }).pipe(refersTo(() => Person)),
	teamId: Schema.String.annotate({ admin: { follows: ['personId'] } }).pipe(refersTo(() => Team)),
	reason: Reason.annotate({ admin: { kind: 'longText' } }),
	status: BookingStatus.annotate({
		admin: {
			as: 'badge',
			variants: { requested: 'warning', confirmed: 'success', declined: 'destructive' }
		}
	}),
	start: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	end: Schema.Int.annotate({ admin: { kind: 'dateTime' } }),
	revision: Schema.Int
});
export type Booking = typeof Booking.Type;

export const BookingField = Schema.Literals(['people', 'period', 'code', 'reason']);
export type BookingField = typeof BookingField.Type;

const KEYS = {
	people: ['personId', 'teamId'],
	period: ['start', 'end'],
	code: ['code'],
	reason: ['reason']
} as const satisfies Readonly<Record<BookingField, ReadonlyArray<keyof Booking>>>;

const changedFields = (before: Booking, after: Booking) =>
	BookingField.literals.filter((field) => KEYS[field].some((key) => before[key] !== after[key]));

const Moment = Schema.Struct({ by: Schema.String, at: Schema.Number });
type Moment = typeof Moment.Type;

const snapshot = { booking: Booking, by: Actor };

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

class BookingExists extends Domain.Rejection('BookingExists') {}
class BookingMissing extends Domain.Rejection('BookingMissing', {
	removed: Schema.NullOr(Moment)
}) {}
class StatusRefused extends Domain.Rejection('StatusRefused', {
	status: BookingStatus,
	...Moment.fields
}) {}
const FieldChange = Schema.Struct({
	field: BookingField,
	by: Schema.String,
	revision: Schema.Int
});
class ChangedMeanwhile extends Domain.Rejection('ChangedMeanwhile', {
	booking: Booking,
	changes: Schema.Array(FieldChange)
}) {}
class PersonRefused extends Domain.Rejection('PersonRefused') {}
class CodeTaken extends Domain.Rejection('CodeTaken') {}
class EndNotAfterStart extends Domain.Rejection('EndNotAfterStart') {}
class RoomOccupied extends Domain.Rejection('RoomOccupied', {
	start: Schema.Int,
	end: Schema.Int
}) {}

const address = { bookingId: Schema.String, roomId: Schema.String };
const editable = {
	personId: Schema.String,
	teamId: Schema.String,
	start: Schema.Int,
	end: Schema.Int,
	code: Schema.String.check(Schema.isTrimmed()),
	reason: Reason
};

class CodeClaimed extends Domain.Event('CodeClaimed', {
	code: Schema.String,
	bookingId: Schema.String
}) {}

export class CodesImported extends Domain.Event('CodesImported', {
	codes: Schema.Record(Schema.String, Schema.String)
}) {}

export class SubmitBooking extends Domain.Command('SubmitBooking', {
	middleware: [ActingPerson, MayCreate],
	input: { ...address, ...editable },
	events: [BookingSubmitted, CodeClaimed],
	rejects: [BookingExists, ReferenceRefused, EndNotAfterStart, RoomOccupied, CodeTaken],
	reply: { booking: Schema.NullOr(Booking) }
}) {}

export class ChangeBooking extends Domain.Command('ChangeBooking', {
	middleware: [ActingPerson],
	input: {
		...address,
		revision: Schema.Int,
		changes: Schema.Struct(Struct.map(editable, Schema.optionalKey))
	},
	events: [BookingChanged, CodeClaimed],
	rejects: [
		BookingMissing,
		PersonRefused,
		ChangedMeanwhile,
		EndNotAfterStart,
		RoomOccupied,
		CodeTaken
	],
	reply: { booking: Schema.NullOr(Booking) }
}) {}

export class ConfirmBooking extends Domain.Command('ConfirmBooking', {
	middleware: [ActingPerson],
	input: address,
	events: [BookingConfirmed],
	rejects: [BookingMissing, StatusRefused]
}) {}

export class DeclineBooking extends Domain.Command('DeclineBooking', {
	middleware: [ActingPerson],
	input: {
		...address,
		message: Reason.check(Schema.isTrimmed(), Schema.isNonEmpty()).annotate({
			title: 'Reason',
			admin: { kind: 'longText' }
		})
	},
	events: [BookingDeclined],
	rejects: [BookingMissing, StatusRefused]
}) {}

export class CancelBooking extends Domain.Command('CancelBooking', {
	middleware: [ActingPerson],
	input: address,
	events: [BookingCanceled],
	rejects: [BookingMissing, StatusRefused]
}) {}

export class RemoveBooking extends Domain.Command('RemoveBooking', {
	middleware: [ActingPerson],
	input: address,
	events: [BookingRemoved],
	rejects: [BookingMissing]
}) {}

const Bookings = Schema.Record(
	Schema.String,
	Schema.Struct({
		booking: Booking,
		moved: Moment,
		removed: Schema.Boolean,
		changes: Schema.Array(FieldChange)
	})
);
type Bookings = typeof Bookings.Type;

export const occupies = ({ status }: Booking) => status === 'requested' || status === 'confirmed';

const find = Effect.fn(function* (bookings: Bookings, bookingId: string) {
	const found = bookings[bookingId];
	const seen = found && sees(yield* CurrentPerson, found.booking) ? found : undefined;
	if (!seen || seen.removed) return yield* new BookingMissing({ removed: seen?.moved ?? null });
	return seen;
});

const checkPeriod = Effect.fn(function* (
	bookings: Bookings,
	{ id, start, end }: Pick<Booking, 'id' | 'start' | 'end'>
) {
	if (end <= start) return yield* new EndNotAfterStart();
	const occupant = Object.values(bookings).find(
		({ booking, removed }) =>
			!removed &&
			booking.id !== id &&
			occupies(booking) &&
			booking.start < end &&
			start < booking.end
	);
	if (occupant)
		return yield* new RoomOccupied({ start: occupant.booking.start, end: occupant.booking.end });
});

const move = Effect.fn(function* (
	bookings: Bookings,
	bookingId: string,
	from: BookingStatus,
	status: BookingStatus
) {
	const { booking, moved } = yield* find(bookings, bookingId);
	if (booking.status !== from)
		return yield* new StatusRefused({ status: booking.status, ...moved });
	return { booking: { ...booking, status }, by: yield* acting };
});

const put =
	(removed: boolean) =>
	(
		bookings: Bookings,
		{ booking, by }: { readonly booking: Booking; readonly by: typeof Actor.Type },
		{ at }: Pick<Domain.Aggregate.Envelope, 'at'>
	): Bookings => {
		const moved: Moment = { by: by.name, at: DateTime.toEpochMillis(at) };
		const { changes = [] } = bookings[booking.id] ?? {};
		return { ...bookings, [booking.id]: { booking, moved, removed, changes } };
	};

export class RoomCalendar extends Domain.Aggregate('RoomCalendar', {
	id: Schema.String,
	state: Bookings,
	initial: {},
	commands: [ConfirmBooking, DeclineBooking, CancelBooking, RemoveBooking],
	events: [BookingSubmitted, BookingChanged],
	keyOf: ({ roomId }) => roomId,
	decide: {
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
			const { booking } = yield* find(bookings, bookingId);
			return [new BookingRemoved({ booking, by: yield* acting })];
		})
	},
	evolve: {
		BookingSubmitted: put(false),
		BookingChanged: (bookings, { booking, by }) => {
			const found = bookings[booking.id];
			if (!found) return bookings;
			const fields = changedFields(found.booking, booking);
			return {
				...bookings,
				[booking.id]: {
					...found,
					booking,
					changes: [
						...found.changes.filter(({ field }) => !fields.includes(field)),
						...fields.map((field) => ({ field, by: by.name, revision: booking.revision }))
					]
				}
			};
		},
		BookingConfirmed: put(false),
		BookingDeclined: put(false),
		BookingCanceled: put(false),
		BookingRemoved: put(true)
	}
}) {}

export const EVERY_CODE = 'every';

export class BookingCodes extends Domain.Aggregate('BookingCodes', {
	id: Schema.String,
	state: Schema.Record(Schema.String, Schema.String),
	initial: {},
	events: [CodeClaimed, CodesImported],
	evolve: {
		CodeClaimed: (codes, { code, bookingId }) => ({ ...codes, [code]: bookingId }),
		CodesImported: (codes, imported) => ({ ...codes, ...imported.codes })
	}
}) {}

const BookingRules = Records.Rules({ schema: Booking });

const calendarAndCodes = {
	reads: { calendar: RoomCalendar, codes: BookingCodes },
	keyOf: ({ roomId }: { readonly roomId: string }) => ({ calendar: roomId, codes: EVERY_CODE })
};

const claimCode = Effect.fn(function* (
	{ state, record }: Domain.Decision.Read<typeof BookingCodes>,
	wanted: string,
	bookingId: string
) {
	const holder = new Map(Object.entries(state));
	let next = holder.size + 1;
	while (holder.has(`BK-${next}`)) next += 1;
	const code = wanted || `BK-${next}`;
	const heldBy = holder.get(code);
	if (heldBy !== undefined && heldBy !== bookingId) return yield* new CodeTaken();
	return { code, claims: heldBy ? [] : [record(new CodeClaimed({ code, bookingId }))] };
});

export class BookingSubmission extends Domain.Decision(SubmitBooking, {
	reads: { ...calendarAndCodes.reads, room: RoomRecord },
	keyOf: ({ roomId }) => ({ ...calendarAndCodes.keyOf({ roomId }), room: roomId }),
	decide: Effect.fn(function* (
		{ calendar, codes, room },
		{ bookingId: id, roomId, personId, teamId, reason, start, end, code: wanted }
	) {
		if (Object.values(codes.state).includes(id)) return yield* new BookingExists();
		yield* BookingRules.checkChosen({ roomId: room });
		yield* checkPeriod(calendar.state, { id, start, end });
		const { code, claims } = yield* claimCode(codes, wanted, id);
		const by = yield* acting;
		const booking = { id, code, roomId, personId, teamId, reason, start, end };
		return [
			calendar.record(
				new BookingSubmitted({ booking: { ...booking, status: 'requested', revision: 1 }, by })
			),
			...claims
		];
	}),
	reply: (_, [submitted]) => ({
		booking: submitted?._tag === 'BookingSubmitted' ? submitted.booking : null
	})
}) {}

export class BookingEdit extends Domain.Decision(ChangeBooking, {
	...calendarAndCodes,
	decide: Effect.fn(function* ({ calendar, codes }, { bookingId, revision, changes }) {
		const found = yield* find(calendar.state, bookingId);
		const { booking } = found;
		if (!sees(yield* CurrentPerson, { ...booking, ...changes })) return yield* new PersonRefused();
		const { code, claims } =
			changes.code === undefined
				? { code: booking.code, claims: [] }
				: yield* claimCode(codes, changes.code, bookingId);
		const edited = { ...booking, ...changes, code, revision: booking.revision + 1 };
		const fields = changedFields(booking, edited);
		const meanwhile = found.changes.filter(
			(change) => change.revision > revision && fields.includes(change.field)
		);
		if (meanwhile.length > 0) return yield* new ChangedMeanwhile({ booking, changes: meanwhile });
		if (fields.length === 0) return [];
		yield* checkPeriod(occupies(booking) ? calendar.state : {}, edited);
		const by = yield* acting;
		return [calendar.record(new BookingChanged({ booking: edited, by })), ...claims];
	}),
	reply: (_, [changed]) => ({
		booking: changed?._tag === 'BookingChanged' ? changed.booking : null
	})
}) {}

class BookingHidden extends Domain.Rejection('BookingHidden') {}

export class BookingDetail extends Domain.View('BookingDetail', {
	from: [RoomCalendar],
	middleware: [ActingPerson],
	rejects: [BookingHidden],
	key: Schema.String,
	keyOf: { RoomCalendar: ({ event }) => event.booking.id },
	state: Schema.NullOr(Booking),
	initial: null,
	evolve: {
		RoomCalendar: (_, event) => (event._tag === 'BookingRemoved' ? null : event.booking)
	}
}) {}

export const BookingDetailLive = BookingDetail.toLayer(
	Effect.succeed(
		Effect.fn(function* ({ mode }, booking) {
			if (!['get', 'watch'].includes(mode) || !sees(yield* CurrentPerson, booking))
				return yield* new BookingHidden();
		})
	)
);

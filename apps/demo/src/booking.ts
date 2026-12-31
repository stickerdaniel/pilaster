import * as Domain from '@alchemy.run/domain';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Record from 'effect/Record';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Choice, refersTo } from '#repo/core';
import { ReferenceRefused } from '#repo/source-domain';
import {
	acting,
	ActingPerson,
	booksFor,
	CurrentPerson,
	MayChangeBookings,
	MayCreate,
	MayManageBookings,
	sees
} from './acting.ts';
import { Actor, Person, Team } from './directory.ts';
import { Records } from './records.ts';
import { between, Room, RoomRecord, unless } from './room.ts';

export const BookingStatus = Schema.Literals(['requested', 'confirmed', 'declined', 'canceled']);
export type BookingStatus = typeof BookingStatus.Type;
export const CONFIRMABLE = ['requested', 'declined', 'canceled'] as const;

const Reason = Schema.String.check(Schema.isMaxLength(500));

export const Booking = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	code: Schema.String.annotate({
		admin: { help: 'Leave empty to get the next free code.' }
	}),
	roomId: Schema.String.pipe(refersTo(() => Room)),
	personId: Schema.String.annotate({ admin: { as: 'person' } }).pipe(refersTo(() => Person)),
	teamId: Schema.NullOr(Schema.String)
		.annotate({ admin: { follows: ['personId'] } })
		.pipe(refersTo(() => Team)),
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

export const BookingField = Schema.Literals(['room', 'people', 'period', 'code', 'reason']);
export type BookingField = typeof BookingField.Type;

const KEYS = {
	room: ['roomId'],
	people: ['personId', 'teamId'],
	period: ['start', 'end'],
	code: ['code'],
	reason: ['reason']
} as const satisfies Readonly<Record<BookingField, ReadonlyArray<keyof Booking>>>;

const changedFields = (before: Booking, after: Booking) =>
	BookingField.literals.filter((field) => KEYS[field].some((key) => before[key] !== after[key]));

const SLOT: readonly BookingField[] = ['room', 'period'];

const touchedBy = (fields: readonly BookingField[]) =>
	fields.some((field) => SLOT.includes(field)) ? [...fields, ...SLOT] : fields;

const Moment = Schema.Struct({ by: Schema.String, at: Schema.Number });
type Moment = typeof Moment.Type;

const FieldChange = Schema.Struct({
	field: BookingField,
	by: Schema.String,
	revision: Schema.Int
});
type FieldChange = typeof FieldChange.Type;

const withChanges = (
	changes: readonly FieldChange[],
	fields: readonly BookingField[],
	{ by, revision }: Omit<FieldChange, 'field'>
) => [
	...changes.filter(({ field }) => !fields.includes(field)),
	...fields.map((field) => ({ field, by, revision }))
];

const snapshot = { booking: Booking, by: Actor };

export class BookingSubmitted extends Domain.Event('BookingSubmitted', snapshot) {}
export class BookingChanged extends Domain.Event('BookingChanged', snapshot) {}
export class BookingArrived extends Domain.Event('BookingArrived', {
	...snapshot,
	statusSet: Moment,
	changes: Schema.Array(FieldChange)
}) {}
export class BookingConfirmed extends Domain.Event('BookingConfirmed', snapshot) {}
export class BookingDeclined extends Domain.Event('BookingDeclined', {
	...snapshot,
	message: Schema.String
}) {}
class BookingFinished extends Domain.Event('BookingFinished', snapshot) {}
class CodeSent extends Domain.Event('CodeSent', snapshot) {}
export class BookingCanceled extends Domain.Event('BookingCanceled', snapshot) {}
export class BookingRemoved extends Domain.Event('BookingRemoved', snapshot) {}

export const bookingEvents = [
	BookingSubmitted,
	BookingChanged,
	BookingArrived,
	BookingConfirmed,
	BookingDeclined,
	BookingFinished,
	CodeSent,
	BookingCanceled,
	BookingRemoved
] as const;

class BookingExists extends Domain.Rejection('BookingExists') {}
class BookingMissing extends Domain.Rejection('BookingMissing', {
	removed: Schema.NullOr(Moment)
}) {}
class BookingMoved extends Domain.Rejection('BookingMoved', {
	roomId: Schema.String,
	by: Schema.String
}) {}
class StatusRefused extends Domain.Rejection('StatusRefused', {
	status: BookingStatus,
	...Moment.fields
}) {}
export class NotStarted extends Domain.Rejection('NotStarted', { start: Schema.Int }) {}
class AlreadyOver extends Domain.Rejection('AlreadyOver', { end: Schema.Int }) {}
class ChangedMeanwhile extends Domain.Rejection('ChangedMeanwhile', {
	booking: Booking,
	changes: Schema.Array(FieldChange)
}) {}
class PersonRefused extends Domain.Rejection('PersonRefused') {}
class TeamRefused extends Domain.Rejection('TeamRefused') {}
class CodeTaken extends Domain.Rejection('CodeTaken') {}
class EndNotAfterStart extends Domain.Rejection('EndNotAfterStart') {}
class RoomOccupied extends Domain.Rejection('RoomOccupied', {
	start: Schema.Int,
	end: Schema.Int
}) {}
class TimesOccupied extends Domain.Rejection('TimesOccupied', {
	occupied: Schema.Array(Schema.Int),
	free: Schema.Int
}) {}

const address = { bookingId: Schema.String, roomId: Schema.String };
type Address = Schema.Struct.Type<typeof address>;
const editable = {
	roomId: Schema.String,
	personId: Schema.String,
	teamId: Schema.String,
	start: Schema.Int,
	end: Schema.Int,
	code: Schema.String.check(Schema.isTrimmed(), Schema.isMaxLength(100)),
	reason: Reason
};

const Counter = Schema.Struct({ next: Schema.Int, ahead: Schema.Array(Schema.Int) });
type Counter = typeof Counter.Type;

class NumberGiven extends Domain.Event('NumberGiven', { number: Schema.Int }) {}
export class NumbersImported extends Domain.Event('NumbersImported', Counter.fields) {}
export class CodeClaimed extends Domain.Event('CodeClaimed', {}) {}
class CodeGiven extends Domain.Event('CodeGiven', {
	bookingId: Schema.String,
	code: Schema.String
}) {}
export class CodesImported extends Domain.Event('CodesImported', {
	codes: Schema.Record(Schema.String, Schema.String)
}) {}

const codeEvents = [NumberGiven, CodeClaimed, CodeGiven] as const;

export class SubmitBooking extends Domain.Command('SubmitBooking', {
	middleware: [ActingPerson, MayCreate],
	input: { bookingId: Schema.String, ...editable },
	events: [BookingSubmitted, ...codeEvents],
	rejects: [BookingExists, ReferenceRefused, EndNotAfterStart, RoomOccupied, CodeTaken],
	reply: { booking: Schema.NullOr(Booking) }
}) {}

export class ChangeBooking extends Domain.Command('ChangeBooking', {
	middleware: [ActingPerson, MayChangeBookings],
	input: {
		...address,
		revision: Schema.Int,
		changes: Schema.Struct(Struct.map(editable, Schema.optionalKey))
	},
	events: [BookingChanged, BookingArrived, ...codeEvents],
	rejects: [
		BookingMissing,
		BookingMoved,
		PersonRefused,
		TeamRefused,
		ChangedMeanwhile,
		ReferenceRefused,
		EndNotAfterStart,
		RoomOccupied,
		CodeTaken
	],
	reply: { booking: Schema.NullOr(Booking) }
}) {}

export class ConfirmBooking extends Domain.Command('ConfirmBooking', {
	middleware: [ActingPerson, MayManageBookings],
	input: address,
	events: [BookingConfirmed],
	rejects: [BookingMissing, BookingMoved, StatusRefused, RoomOccupied]
}) {}

export class DeclineBooking extends Domain.Command('DeclineBooking', {
	middleware: [ActingPerson, MayManageBookings],
	input: {
		...address,
		message: Reason.check(Schema.isTrimmed(), Schema.isNonEmpty()).annotate({
			title: 'Reason',
			admin: { kind: 'longText' }
		})
	},
	events: [BookingDeclined],
	rejects: [BookingMissing, BookingMoved, StatusRefused]
}) {}

export class FinishBooking extends Domain.Command('FinishBooking', {
	middleware: [ActingPerson, MayManageBookings],
	input: address,
	events: [BookingFinished],
	rejects: [BookingMissing, BookingMoved, StatusRefused, NotStarted, AlreadyOver],
	reply: { booking: Schema.NullOr(Booking) }
}) {}

const Interval = Choice({ day: 'Day', week: 'Week', month: 'Month' });

export class RepeatBooking extends Domain.Command('RepeatBooking', {
	middleware: [ActingPerson, MayManageBookings],
	input: {
		...address,
		copyId: Schema.String,
		every: unless(Interval, 'week'),
		times: unless(between(1, 15), 1).annotate({ title: 'New bookings' }),
		leaveOut: unless(Schema.Boolean, false).annotate({ title: 'Leave out occupied times' })
	},
	events: [BookingSubmitted, BookingConfirmed, NumberGiven, CodeGiven],
	rejects: [
		BookingExists,
		BookingMissing,
		BookingMoved,
		StatusRefused,
		ReferenceRefused,
		TimesOccupied
	],
	reply: { ids: Schema.Array(Schema.String), starts: Schema.Array(Schema.Int) }
}) {}

export class ResendCode extends Domain.Command('ResendCode', {
	middleware: [ActingPerson, MayManageBookings],
	input: address,
	events: [CodeSent],
	rejects: [BookingMissing, BookingMoved, StatusRefused]
}) {}

export class CancelBooking extends Domain.Command('CancelBooking', {
	middleware: [ActingPerson, MayChangeBookings],
	input: address,
	events: [BookingCanceled],
	rejects: [BookingMissing, BookingMoved, StatusRefused]
}) {}

export class RemoveBooking extends Domain.Command('RemoveBooking', {
	middleware: [ActingPerson, MayChangeBookings],
	input: address,
	events: [BookingRemoved],
	rejects: [BookingMissing, BookingMoved]
}) {}

const Bookings = Schema.Record(
	Schema.String,
	Schema.Struct({
		booking: Booking,
		statusSet: Moment,
		removed: Schema.Boolean,
		changes: Schema.Array(FieldChange)
	})
);
type Bookings = typeof Bookings.Type;

export const occupies = ({ status }: Booking) => status === 'requested' || status === 'confirmed';

const find = Effect.fn(function* (bookings: Bookings, bookingId: string) {
	const found = bookings[bookingId];
	const seen = found && sees(yield* CurrentPerson, found.booking) ? found : undefined;
	if (!seen || seen.removed) return yield* new BookingMissing({ removed: seen?.statusSet ?? null });
	return seen;
});

const checkPlace = ({ booking, statusSet, changes }: Bookings[string], { roomId }: Address) => {
	const { by } = changes.find(({ field }) => field === 'room') ?? statusSet;
	return booking.roomId === roomId ? Effect.void : new BookingMoved({ roomId: booking.roomId, by });
};

const findIn = Effect.fn(function* (bookings: Bookings, at: Address) {
	const found = yield* find(bookings, at.bookingId);
	yield* checkPlace(found, at);
	return { ...found, next: { ...found.booking, revision: found.booking.revision + 1 } };
});

type Slot = Pick<Booking, 'id' | 'roomId' | 'start' | 'end'>;
type Period = Pick<Booking, 'start' | 'end'>;

const overlaps = (one: Period, other: Period) => one.start < other.end && other.start < one.end;

const occupantOf = (bookings: Bookings, slot: Slot) =>
	Object.values(bookings).find(
		({ booking, removed }) =>
			!removed &&
			booking.id !== slot.id &&
			booking.roomId === slot.roomId &&
			occupies(booking) &&
			overlaps(booking, slot)
	)?.booking;

const checkFree = (bookings: Bookings, slot: Slot) => {
	const occupant = occupantOf(bookings, slot);
	return occupant ? new RoomOccupied({ start: occupant.start, end: occupant.end }) : Effect.void;
};

const checkPeriod = (bookings: Bookings, slot: Slot) =>
	slot.end <= slot.start ? new EndNotAfterStart() : checkFree(bookings, slot);

const move = Effect.fn(function* (
	bookings: Bookings,
	at: Address,
	from: readonly BookingStatus[],
	status: BookingStatus
) {
	const { booking, statusSet, next } = yield* findIn(bookings, at);
	if (!from.includes(booking.status))
		return yield* new StatusRefused({ status: booking.status, ...statusSet });
	return { booking: { ...next, status }, by: yield* acting };
});

const MINUTE = 60_000;

export const finishing = ({ start, end }: Booking) => ({
	from: start,
	until: end,
	early: new NotStarted({ start })
});

const edit = (
	bookings: Bookings,
	{ booking, by }: { readonly booking: Booking; readonly by: typeof Actor.Type }
): Bookings => {
	const found = bookings[booking.id];
	if (!found) return bookings;
	const changes = withChanges(found.changes, changedFields(found.booking, booking), {
		by: by.name,
		revision: booking.revision
	});
	return { ...bookings, [booking.id]: { ...found, booking, changes } };
};

const put =
	(removed: boolean) =>
	(
		bookings: Bookings,
		{ booking, by }: { readonly booking: Booking; readonly by: typeof Actor.Type },
		{ at }: Pick<Domain.Aggregate.Envelope, 'at'>
	): Bookings => {
		const statusSet: Moment = { by: by.name, at: DateTime.toEpochMillis(at) };
		const { changes = [] } = bookings[booking.id] ?? {};
		return { ...bookings, [booking.id]: { booking, statusSet, removed, changes } };
	};

export class RoomCalendar extends Domain.Aggregate('RoomCalendar', {
	id: Schema.String,
	state: Bookings,
	initial: {},
	commands: [
		ConfirmBooking,
		DeclineBooking,
		FinishBooking,
		ResendCode,
		CancelBooking,
		RemoveBooking
	],
	events: [BookingSubmitted, BookingChanged, BookingArrived],
	keyOf: ({ roomId }) => roomId,
	decide: {
		ConfirmBooking: Effect.fn(function* (bookings, at) {
			const moved = yield* move(bookings, at, CONFIRMABLE, 'confirmed');
			yield* checkFree(bookings, moved.booking);
			return [new BookingConfirmed(moved)];
		}),
		DeclineBooking: (bookings, { message, ...at }) =>
			Effect.map(move(bookings, at, ['requested'], 'declined'), (moved) => [
				new BookingDeclined({ ...moved, message })
			]),
		FinishBooking: Effect.fn(function* (bookings, at, { now }) {
			const { booking, by } = yield* move(bookings, at, ['confirmed'], 'confirmed');
			const time = DateTime.toEpochMillis(now);
			const { from, until, early } = finishing(booking);
			if (time < from) return yield* early;
			if (time >= until) return yield* new AlreadyOver({ end: until });
			const end = Math.max(from + MINUTE, Math.floor(time / MINUTE) * MINUTE);
			return end < until ? [new BookingFinished({ booking: { ...booking, end }, by })] : [];
		}),
		ResendCode: (bookings, at) =>
			Effect.map(move(bookings, at, ['confirmed'], 'confirmed'), (sent) => [new CodeSent(sent)]),
		CancelBooking: (bookings, at) =>
			Effect.map(move(bookings, at, ['confirmed'], 'canceled'), (moved) => [
				new BookingCanceled(moved)
			]),
		RemoveBooking: Effect.fn(function* (bookings, at) {
			const { next } = yield* findIn(bookings, at);
			return [new BookingRemoved({ booking: next, by: yield* acting })];
		})
	},
	evolve: {
		BookingSubmitted: put(false),
		BookingChanged: edit,
		BookingArrived: (bookings, { booking, statusSet, changes }) => ({
			...bookings,
			[booking.id]: { booking, statusSet, removed: false, changes }
		}),
		BookingConfirmed: put(false),
		BookingDeclined: put(false),
		BookingFinished: edit,
		CodeSent: edit,
		BookingCanceled: put(false),
		BookingRemoved: put(true)
	},
	reply: {
		FinishBooking: (_, [finished]) => ({ booking: finished?.booking ?? null })
	}
}) {}

export const EVERY_NUMBER = 'every';

export const counted = ({ next, ahead }: Counter, numbers: Iterable<number>): Counter => {
	const given = new Set([...ahead, ...numbers]);
	let free = next;
	while (given.delete(free)) free += 1;
	return { next: free, ahead: [...given] };
};

export class CodeCounter extends Domain.Aggregate('CodeCounter', {
	id: Schema.String,
	state: Counter,
	initial: { next: 1, ahead: [] },
	events: [NumberGiven, NumbersImported],
	evolve: {
		NumberGiven: (counter, { number }) => counted(counter, [number]),
		NumbersImported: (_, { next, ahead }) => ({ next, ahead })
	}
}) {}

export class CodeClaim extends Domain.Aggregate('CodeClaim', {
	id: Schema.String,
	state: Schema.Boolean,
	initial: false,
	events: [CodeClaimed],
	evolve: { CodeClaimed: () => true }
}) {}

export class BookingCodes extends Domain.Aggregate('BookingCodes', {
	id: Schema.String,
	state: Schema.Record(Schema.String, Schema.Array(Schema.String)),
	initial: {},
	events: [CodeGiven, CodesImported],
	evolve: {
		CodeGiven: (known, { bookingId, code }) => ({
			...known,
			[bookingId]: [...(known[bookingId] ?? []), code]
		}),
		CodesImported: (known, { codes }) => ({ ...known, ...Record.map(codes, (code) => [code]) })
	}
}) {}

export const codeAggregates = [CodeCounter, CodeClaim, BookingCodes] as const;

export const shardOf = (bookingId: string) => bookingId.slice(-2);

export const numberIn = (code: string) => {
	const [, digits] = /^BK-([1-9]\d{0,14})$/.exec(code) ?? [];
	return digits === undefined ? undefined : Number(digits);
};

const codeOf = (number: number) => `BK-${number}`;

const codeReads = { known: BookingCodes, counter: CodeCounter, claim: CodeClaim };

const codeKeys = (bookingId: string, wanted: string | undefined) => ({
	known: wanted === undefined ? [] : [shardOf(bookingId)],
	counter: wanted === undefined ? [] : [EVERY_NUMBER],
	claim: wanted ? [wanted] : []
});

const BookingRules = Records.Rules({ schema: Booking });

type CodeReads = {
	readonly [K in keyof typeof codeReads]: ReadonlyArray<
		Domain.Decision.Read<(typeof codeReads)[K]>
	>;
};

const claimCode = Effect.fn(function* (
	{ known: [known], counter: [counter], claim: [claim] }: CodeReads,
	wanted: string,
	bookingId: string
) {
	if (!known || !counter) return { code: wanted, claims: [] };
	const { next, ahead } = counter.state;
	const code = wanted || codeOf(next);
	if (known.state[bookingId]?.includes(code)) return { code, claims: [] };
	const given = known.record(new CodeGiven({ bookingId, code }));
	const number = numberIn(code);
	if (number === undefined) {
		if (!claim || claim.state) return yield* new CodeTaken();
		return { code, claims: [given, claim.record(new CodeClaimed())] };
	}
	if (number < next || ahead.includes(number)) return yield* new CodeTaken();
	return { code, claims: [given, counter.record(new NumberGiven({ number }))] };
});

export class BookingSubmission extends Domain.Decision(SubmitBooking, {
	reads: { calendar: RoomCalendar, room: RoomRecord, ...codeReads },
	keyOf: ({ roomId, bookingId, code }) => ({
		calendar: roomId,
		room: roomId,
		...codeKeys(bookingId, code)
	}),
	decide: Effect.fn(function* (
		{ calendar, room, ...codes },
		{ bookingId: id, roomId, personId, teamId, reason, start, end, code: wanted }
	) {
		if (codes.known[0]?.state[id]) return yield* new BookingExists();
		yield* BookingRules.checkChosen({ roomId: room });
		yield* checkPeriod(calendar.state, { id, roomId, start, end });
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
	reads: { calendar: RoomCalendar, target: RoomCalendar, room: RoomRecord, ...codeReads },
	keyOf: ({ bookingId, roomId, changes: { roomId: wanted = roomId, code } }) => ({
		calendar: roomId,
		target: wanted,
		room: wanted,
		...codeKeys(bookingId, code)
	}),
	decide: Effect.fn(function* (
		{ calendar, target, room, ...codes },
		{ bookingId, roomId, revision, changes }
	) {
		const found = yield* find(calendar.state, bookingId);
		const { booking, statusSet } = found;
		const asker = yield* CurrentPerson;
		if (!sees(asker, { ...booking, ...changes })) return yield* new PersonRefused();
		const { teamId } = changes;
		if (teamId !== undefined && teamId !== booking.teamId && !booksFor(asker, teamId))
			return yield* new TeamRefused();
		const { code, claims } = yield* claimCode(codes, changes.code ?? booking.code, bookingId);
		const edited = { ...booking, ...changes, code, revision: booking.revision + 1 };
		const fields = changedFields(booking, edited);
		const touched = touchedBy(fields);
		const meanwhile = found.changes.filter(
			(change) => change.revision > revision && touched.includes(change.field)
		);
		if (meanwhile.length > 0) return yield* new ChangedMeanwhile({ booking, changes: meanwhile });
		yield* checkPlace(found, { bookingId, roomId });
		if (fields.length === 0) return [];
		const moves = fields.includes('room');
		if (moves) yield* BookingRules.checkChosen({ roomId: room });
		yield* checkPeriod(occupies(booking) ? target.state : {}, edited);
		const by = yield* acting;
		const arrival = {
			booking: edited,
			by,
			statusSet,
			changes: withChanges(found.changes, fields, { by: by.name, revision: edited.revision })
		};
		return [
			calendar.record(new BookingChanged({ booking: edited, by })),
			...(moves ? [target.record(new BookingArrived(arrival))] : []),
			...claims
		];
	}),
	reply: (_, [changed]) => ({
		booking: changed?._tag === 'BookingChanged' ? changed.booking : null
	})
}) {}

const repeated = (
	{ roomId, start, end }: Booking,
	every: typeof Interval.Type,
	copyId: string,
	step: number
): Slot => {
	const from = DateTime.add(DateTime.makeUnsafe(start), { [`${every}s`]: step });
	const at = DateTime.toEpochMillis(from);
	return { id: `${step}-${copyId}`, roomId, start: at, end: at + end - start };
};

const freeOf = (bookings: Bookings, slots: readonly Slot[]) =>
	slots.reduce<readonly Slot[]>(
		(free, slot) =>
			occupantOf(bookings, slot) || free.some((other) => overlaps(other, slot))
				? free
				: [...free, slot],
		[]
	);

const nextNumbers = (counter: Counter, count: number): readonly number[] =>
	count === 0 ? [] : [counter.next, ...nextNumbers(counted(counter, [counter.next]), count - 1)];

export class BookingRepetition extends Domain.Decision(RepeatBooking, {
	reads: { calendar: RoomCalendar, room: RoomRecord, known: BookingCodes, counter: CodeCounter },
	keyOf: ({ roomId, copyId }) => ({
		calendar: roomId,
		room: roomId,
		known: shardOf(copyId),
		counter: EVERY_NUMBER
	}),
	decide: Effect.fn(function* (
		{ calendar, room, known, counter },
		{ copyId, every, times, leaveOut, ...at }
	) {
		const { booking, statusSet } = yield* findIn(calendar.state, at);
		const { status } = booking;
		if (!occupies(booking)) return yield* new StatusRefused({ status, ...statusSet });
		const slots = Array.from({ length: times }, (_, index) =>
			repeated(booking, every, copyId, index + 1)
		);
		if (slots.some(({ id }) => known.state[id])) return yield* new BookingExists();
		yield* BookingRules.checkChosen({ roomId: room });
		const free = freeOf(calendar.state, slots);
		if (free.length === 0 || (free.length < times && !leaveOut)) {
			const occupied = slots.filter((slot) => !free.includes(slot)).map(({ start }) => start);
			return yield* new TimesOccupied({ occupied, free: free.length });
		}
		const numbers = nextNumbers(counter.state, free.length);
		const by = yield* acting;
		return free.flatMap((slot, index) => {
			const number = numbers[index] ?? 0;
			const code = codeOf(number);
			const copy = { ...booking, ...slot, code, status: 'requested', revision: 1 } as const;
			const confirmed = { ...copy, status, revision: 2 };
			return [
				calendar.record(new BookingSubmitted({ booking: copy, by })),
				...(status === 'confirmed'
					? [calendar.record(new BookingConfirmed({ booking: confirmed, by }))]
					: []),
				known.record(new CodeGiven({ bookingId: slot.id, code })),
				counter.record(new NumberGiven({ number }))
			];
		});
	}),
	reply: (_, events) => {
		const made = events.flatMap((event) =>
			event._tag === 'BookingSubmitted' ? [event.booking] : []
		);
		return { ids: made.map(({ id }) => id), starts: made.map(({ start }) => start) };
	}
}) {}

export class BookingHidden extends Domain.Rejection('BookingHidden') {}

export class BookingDetail extends Domain.View('BookingDetail', {
	from: [RoomCalendar],
	middleware: [ActingPerson],
	rejects: [BookingHidden],
	key: Schema.String,
	keyOf: { RoomCalendar: ({ event }) => event.booking.id },
	state: Schema.NullOr(Schema.Struct({ booking: Booking, removed: Schema.Boolean })),
	initial: null,
	evolve: {
		RoomCalendar: (known, { _tag, booking }) =>
			known && known.booking.revision >= booking.revision
				? known
				: { booking, removed: _tag === 'BookingRemoved' }
	}
}) {}

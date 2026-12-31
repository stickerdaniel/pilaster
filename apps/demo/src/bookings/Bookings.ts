import * as Admin from '#repo/core';
import type { ReferenceRefused } from '#repo/source-domain';
import {
	ActingPerson,
	CurrentPerson,
	MayChangeBookings,
	MayCreate,
	MayListBookings,
	MayManageBookings
} from '../acting.ts';
import {
	Booking,
	CancelBooking,
	ChangeBooking,
	CONFIRMABLE,
	ConfirmBooking,
	DeclineBooking,
	FinishBooking,
	finishing,
	RemoveBooking,
	RepeatBooking,
	ResendCode,
	SubmitBooking,
	type BookingField,
	type BookingStatus
} from '../booking.ts';
import {
	BookingActions,
	BookingCount,
	BookingLastPage,
	BookingOptions,
	BookingPage,
	BookingRecord,
	BookingTally
} from '../queries.ts';
import { daysOf, momentOf, period } from './format.ts';

const place = { bookingId: 'id', roomId: 'roomId' } as const;

interface Moment {
	readonly by: string;
	readonly at: number;
}

const missing = {
	current: ({ removed }: { readonly removed: Moment | null }) => (removed ? null : undefined),
	text: ({ removed }: { readonly removed: Moment | null }, { now }: Admin.About) =>
		removed
			? `${removed.by} removed it ${momentOf(removed.at, now)}. A removed booking cannot be changed.`
			: 'This booking is no longer available to you.'
};

const RULES: Readonly<Record<BookingStatus, string>> = {
	requested: 'A requested booking can be confirmed or declined.',
	confirmed: 'A confirmed booking can be finished or canceled.',
	declined: 'A declined booking can still be confirmed.',
	canceled: 'A canceled booking can be confirmed again.'
};

const moved = {
	current: ({ status }: { readonly status: BookingStatus }) => ({ status }),
	text: ({ status, by, at }: Moment & { readonly status: BookingStatus }, { now }: Admin.About) =>
		`${by} ${status} it ${momentOf(at, now)}. ${RULES[status]}`
};

const occupied = {
	at: ['start', 'end'],
	text: ({ start, end }: { readonly start: number; readonly end: number }) =>
		`The room is occupied on ${period(start, end)}.`
} as const;

interface Period {
	readonly start?: number;
	readonly end?: number;
}

const HOUR = 3_600_000;

const endsTooEarly = {
	at: ['end'],
	text: () => 'The end must be after the start.',
	foreseen: ({ start, end }: Period) => start !== undefined && end !== undefined && end <= start
} as const;

const codeTaken = { at: ['code'], text: () => 'Another booking has this code.' } as const;

const notOffered = {
	at: ['roomId'],
	text: ({ chosen: [room] }: ReferenceRefused, { label }: Admin.About) =>
		`${label('roomId', room?.id ?? '')} can no longer be booked. Choose another room.`
} as const;

const elsewhere = {
	current: ({ roomId }: { readonly roomId: string }) => ({ roomId }),
	text: (
		{ by, roomId }: { readonly by: string; readonly roomId: string },
		{ label }: Admin.About
	) => `${by} moved it to ${label('roomId', roomId)}.`
};

const INPUTS = {
	room: ['roomId'],
	people: ['personId', 'teamId'],
	period: ['start', 'end'],
	code: ['code'],
	reason: ['reason']
} as const satisfies Readonly<Record<BookingField, ReadonlyArray<keyof Booking>>>;

const theirs = (field: BookingField, booking: Booking, { label }: Admin.About) => {
	const { roomId, personId, teamId, start, end, code, reason } = booking;
	return {
		room: `the room to ${label('roomId', roomId)}`,
		people: `the person to ${label('personId', personId)}, ${teamId ? label('teamId', teamId) : 'no team'}`,
		period: `the time to ${period(start, end)}`,
		code: `the code to ${code}`,
		reason: reason ? `the reason to "${reason}"` : 'the reason to nothing'
	}[field];
};

export class Create extends Admin.Action('Create', {
	command: SubmitBooking,
	right: MayCreate,
	title: 'Create booking',
	given: { bookingId: Admin.NewId },
	suggests: { end: ({ start }) => (start === undefined ? undefined : start + HOUR) },
	saves: ({ booking }) => booking,
	refusals: {
		BookingExists: { text: () => 'Another booking has this ID already.' },
		ReferenceRefused: notOffered,
		RoomOccupied: occupied,
		EndNotAfterStart: endsTooEarly,
		CodeTaken: codeTaken
	}
}) {}

export class Edit extends Admin.Action('Edit', {
	command: ChangeBooking,
	right: MayChangeBookings,
	on: Booking,
	title: 'Edit',
	submit: 'Save',
	given: { ...place, revision: 'revision' },
	saves: ({ booking }) => booking,
	refusals: {
		RoomOccupied: occupied,
		EndNotAfterStart: endsTooEarly,
		CodeTaken: codeTaken,
		ReferenceRefused: notOffered,
		BookingMissing: missing,
		BookingMoved: { ...elsewhere, sendAgain: ({ roomId }) => ({ roomId }) },
		PersonRefused: {
			at: ['personId'],
			text: () => 'You can only keep this booking in your own name.'
		},
		TeamRefused: { at: ['teamId'], text: () => 'You are not in this team.' },
		ChangedMeanwhile: {
			current: ({ booking }) => booking,
			each: (rejection) => rejection.changes.map((change) => ({ ...rejection, changes: [change] })),
			at: ({ changes }) => changes.flatMap(({ field }) => INPUTS[field]),
			text: ({ booking, changes }, about) =>
				changes.map(({ by, field }) => `${by} changed ${theirs(field, booking, about)}.`).join(' ')
		}
	}
}) {}

export class Confirm extends Admin.Action('Confirm', {
	command: ConfirmBooking,
	right: MayManageBookings,
	on: Booking,
	title: 'Confirm',
	submit: 'Confirm booking',
	when: { status: CONFIRMABLE },
	given: place,
	sets: { status: 'confirmed' },
	text: ({ start, end }, label) =>
		`${label('roomId')} will be booked for ${label('teamId') || label('personId')} on ${period(start, end)}.`,
	refusals: {
		BookingMissing: missing,
		BookingMoved: elsewhere,
		StatusRefused: moved,
		RoomOccupied: {
			text: (taken) => `${occupied.text(taken)} Edit the booking to choose another time or room.`
		}
	}
}) {}

export class Decline extends Admin.Action('Decline', {
	command: DeclineBooking,
	right: MayManageBookings,
	on: Booking,
	title: 'Decline',
	submit: 'Decline booking',
	when: { status: ['requested'] },
	given: place,
	sets: { status: 'declined' },
	text: ({ start, end }, label) =>
		`Declining will free ${label('roomId')} on ${period(start, end)}. The reason will appear in the history of the booking.`,
	refusals: { BookingMissing: missing, BookingMoved: elsewhere, StatusRefused: moved }
}) {}

export class Finish extends Admin.Action('Finish', {
	command: FinishBooking,
	right: MayManageBookings,
	on: Booking,
	title: 'Finish',
	submit: 'Finish booking',
	done: 'finished',
	when: { status: ['confirmed'] },
	during: finishing,
	given: place,
	saves: ({ booking }) => booking,
	text: ({ start, end }, label) =>
		`${label('teamId')} has ${label('roomId')} on ${period(start, end)}. The booking will end now, and the rest of that time will be free for others.`,
	refusals: {
		BookingMissing: missing,
		BookingMoved: elsewhere,
		StatusRefused: moved,
		NotStarted: { text: ({ start }, { now }) => `It starts ${momentOf(start, now)}.` },
		AlreadyOver: { text: ({ end }, { now }) => `It ended ${momentOf(end, now)}.` }
	}
}) {}

export class Repeat extends Admin.Action('Repeat', {
	command: RepeatBooking,
	right: MayManageBookings,
	on: Booking,
	title: 'Repeat',
	submit: 'Repeat booking',
	done: 'repeated',
	when: { status: ['requested', 'confirmed'] },
	given: { ...place, copyId: Admin.NewId },
	tells: ({ starts }) =>
		`New ${starts.length === 1 ? 'booking' : 'bookings'} on ${daysOf(starts)}.`,
	opens: ({ ids: [id, ...others] }) =>
		id === undefined || others.length > 0 ? undefined : { resourceName: 'Bookings', id },
	text: ({ start, end, status }, label) =>
		`${label('teamId')} has ${label('roomId')} on ${period(start, end)}. Each new booking will last as long, start at the same time of day and be ${status} too.`,
	refusals: {
		BookingExists: { text: () => 'Another booking has this ID already.' },
		BookingMissing: missing,
		BookingMoved: elsewhere,
		StatusRefused: moved,
		ReferenceRefused: {
			text: ({ chosen: [room] }, { label }) =>
				`${label('roomId', room?.id ?? '')} can no longer be booked.`
		},
		TimesOccupied: {
			at: ({ free }) => [free === 0 ? 'every' : 'leaveOut'],
			text: ({ occupied, free }) =>
				`The room is occupied on ${daysOf(occupied)}. ${free === 0 ? 'No time is free.' : 'Leave out occupied times, or choose others.'}`
		}
	}
}) {}

export class Resend extends Admin.Action('Resend', {
	command: ResendCode,
	right: MayManageBookings,
	on: Booking,
	title: 'Resend code',
	submit: 'Send code',
	when: { status: ['confirmed'] },
	given: place,
	done: 'sent again',
	text: ({ code }, label) => `${label('personId')} will get the code ${code} once more.`,
	refusals: { BookingMissing: missing, BookingMoved: elsewhere, StatusRefused: moved }
}) {}

export class Cancel extends Admin.Action('Cancel', {
	command: CancelBooking,
	right: MayChangeBookings,
	on: Booking,
	title: 'Cancel booking',
	dismiss: 'Keep booking',
	danger: true,
	when: { status: ['confirmed'] },
	given: place,
	sets: { status: 'canceled' },
	text: ({ start, end }, label) =>
		`${label('personId')} will lose ${label('roomId')} on ${period(start, end)}. That time will be free for others again.`,
	refusals: { BookingMissing: missing, BookingMoved: elsewhere, StatusRefused: moved }
}) {}

export class Remove extends Admin.Action('Remove', {
	command: RemoveBooking,
	right: MayChangeBookings,
	on: Booking,
	title: 'Remove',
	submit: 'Remove booking',
	dismiss: 'Keep booking',
	danger: true,
	given: place,
	removes: true,
	text: ({ code, start, end }, label) =>
		`${code} will leave the list for good: the booking of ${label('personId')} for ${label('roomId')} on ${period(start, end)}, with its reason. You cannot undo this.`,
	refusals: { BookingMissing: missing, BookingMoved: elsewhere }
}) {}

export class Bookings extends Admin.Resource('Bookings', {
	schema: Booking,
	right: { list: MayListBookings, record: ActingPerson },
	reads: {
		list: BookingPage,
		total: BookingCount,
		lastPage: BookingLastPage,
		record: BookingRecord,
		available: BookingActions,
		choices: BookingOptions,
		tally: BookingTally
	},
	title: 'code',
	search: ['roomId', 'personId', 'teamId'],
	filters: ['status', 'roomId', 'personId', 'end', 'reason'],
	waits: { status: 'requested' },
	sorts: ['start', 'end'],
	list: ['code', 'roomId', 'personId', 'teamId', 'start', 'end', 'status'],
	widths: { code: 80, teamId: 120 },
	calendar: {
		start: 'start',
		end: 'end',
		beside: 'roomId',
		name: ['reason', 'teamId', 'personId'],
		outlined: { status: ['requested'] },
		where: { status: ['requested', 'confirmed'] }
	},
	detail: ['code', 'status', 'roomId', 'teamId', 'personId', 'start', 'end', 'reason', 'id'],
	person: CurrentPerson,
	access: { roomId: { readOnly: ({ person }) => person.role === 'member' } },
	create: Create,
	update: Edit,
	actions: [Confirm, Decline, Finish, Cancel, Repeat, Resend, Remove]
}) {}

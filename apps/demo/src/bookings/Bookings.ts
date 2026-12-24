import * as Admin from '#repo/core';
import { ActingPerson } from '../acting.ts';
import {
	Booking,
	CancelBooking,
	ChangeBooking,
	ConfirmBooking,
	DeclineBooking,
	RemoveBooking,
	SubmitBooking
} from '../booking.ts';
import {
	BookingCount,
	BookingLastPage,
	BookingOptions,
	BookingPage,
	BookingRecord
} from '../queries.ts';
import { period } from './format.ts';

const place = { bookingId: 'id', roomId: 'roomId' } as const;

const missing = { text: () => 'A removed booking cannot be changed.' };

const occupied = {
	at: ['start', 'end'],
	text: ({ start, end }: { readonly start: number; readonly end: number }) =>
		`The room is occupied on ${period(start, end)}.`
} as const;

const endsTooEarly = { at: ['end'], text: () => 'The end must be after the start.' } as const;

const codeTaken = { at: ['code'], text: () => 'Another booking has this code.' } as const;

export class Create extends Admin.Action('Create', {
	command: SubmitBooking,
	right: ActingPerson,
	title: 'Create booking',
	given: { bookingId: Admin.CommandId },
	refusals: { RoomOccupied: occupied, EndNotAfterStart: endsTooEarly, CodeTaken: codeTaken }
}) {}

export class Edit extends Admin.Action('Edit', {
	command: ChangeBooking,
	right: ActingPerson,
	on: Booking,
	title: 'Edit',
	submit: 'Save',
	given: { ...place, revision: 'revision' },
	shows: ['roomId'],
	refusals: {
		RoomOccupied: occupied,
		EndNotAfterStart: endsTooEarly,
		CodeTaken: codeTaken,
		BookingMissing: missing
	}
}) {}

export class Confirm extends Admin.Action('Confirm', {
	command: ConfirmBooking,
	right: ActingPerson,
	on: Booking,
	title: 'Confirm',
	submit: 'Confirm booking',
	when: { status: ['requested'] },
	given: place,
	sets: { status: 'confirmed' },
	text: ({ start, end }, label) =>
		`${label('roomId')} is then booked for ${label('teamId')} on ${period(start, end)}.`,
	refusals: { BookingMissing: missing }
}) {}

export class Decline extends Admin.Action('Decline', {
	command: DeclineBooking,
	right: ActingPerson,
	on: Booking,
	title: 'Decline',
	submit: 'Decline booking',
	when: { status: ['requested'] },
	given: place,
	sets: { status: 'declined' },
	text: ({ start, end }, label) =>
		`Declining frees ${label('roomId')} on ${period(start, end)}. The reason appears in the history of the booking.`,
	refusals: { BookingMissing: missing }
}) {}

export class Cancel extends Admin.Action('Cancel', {
	command: CancelBooking,
	right: ActingPerson,
	on: Booking,
	title: 'Cancel booking',
	dismiss: 'Keep booking',
	danger: true,
	when: { status: ['confirmed'] },
	given: place,
	sets: { status: 'canceled' },
	text: ({ start, end }, label) =>
		`${label('personId')} loses ${label('roomId')} on ${period(start, end)}. Others can book that time again.`,
	refusals: { BookingMissing: missing }
}) {}

export class Remove extends Admin.Action('Remove', {
	command: RemoveBooking,
	right: ActingPerson,
	on: Booking,
	title: 'Remove',
	submit: 'Remove booking',
	dismiss: 'Keep booking',
	danger: true,
	given: place,
	removes: true,
	text: ({ code, start, end }, label) =>
		`${code} leaves the list for good: the booking of ${label('personId')} for ${label('roomId')} on ${period(start, end)}, with its reason. You cannot undo this.`,
	refusals: { BookingMissing: missing }
}) {}

export class Bookings extends Admin.Resource('Bookings', {
	schema: Booking,
	right: ActingPerson,
	reads: {
		list: BookingPage,
		total: BookingCount,
		lastPage: BookingLastPage,
		record: BookingRecord,
		choices: BookingOptions
	},
	title: 'code',
	search: ['roomId', 'personId', 'teamId'],
	filters: ['status'],
	sorts: ['start', 'end'],
	list: ['code', 'roomId', 'personId', 'teamId', 'start', 'end', 'status'],
	detail: ['code', 'status', 'roomId', 'teamId', 'personId', 'start', 'end', 'reason', 'id'],
	create: Create,
	update: Edit,
	actions: [Confirm, Decline, Cancel, Remove]
}) {}

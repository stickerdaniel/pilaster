import * as Admin from '#repo/core';
import { MayChangeRooms, MayListBookings, MayOpenRooms } from '../acting.ts';
import { Bookings } from '../bookings/Bookings.ts';
import { LinkEveryRoom, LinkRoom, websiteOf } from '../calendar-link.ts';
import { Records } from '../records.ts';
import { RepairRecord } from '../repairs/repair.ts';
import { Repairs } from '../repairs/Repairs.ts';
import {
	AddRoom,
	blocksClosing,
	ChangeRoom,
	CloseRoom,
	Room,
	RoomRecord,
	RoomRules
} from '../room.ts';
import { Request, RequestCount, RequestLastPage, RequestPage } from './requests.ts';

const missing = { text: () => 'This room is no longer available to you.' };

class Create extends Admin.Action('Create', {
	command: AddRoom,
	right: MayChangeRooms,
	title: 'Create room',
	given: { roomId: Admin.NewId },
	saves: ({ room }) => room,
	refusals: { RoomExists: { text: () => 'Another room has this ID already.' } }
}) {}

class Edit extends Admin.Action('Edit', {
	command: ChangeRoom,
	right: MayChangeRooms,
	on: Room,
	title: 'Edit',
	submit: 'Save',
	given: { roomId: 'id' },
	shows: ['slot'],
	saves: ({ room }) => room,
	refusals: { RoomMissing: missing }
}) {}

class Close extends Admin.Action('Close', {
	command: CloseRoom,
	right: MayChangeRooms,
	on: Room,
	many: true,
	title: 'Close room',
	titleOfMany: (count) =>
		`Close ${count.toLocaleString('en')} ${count === 1 ? 'room' : 'rooms'} for bookings`,
	dismiss: 'Keep open',
	when: { status: ['open'] },
	blockedBy: blocksClosing,
	given: { roomId: 'id' },
	sets: { status: 'closed' },
	text: ({ name }) => `${name} will be closed for new bookings. Its bookings will stay.`,
	refusals: {
		RoomMissing: missing,
		RoomIsClosed: {
			current: () => ({ status: 'closed' as const }),
			text: () => 'Somebody was faster.'
		},
		IntercomRings: {
			text: () => 'The intercom rings in this room. Move it first, then untick Intercom.'
		}
	}
}) {}

const calendar = {
	right: MayListBookings,
	title: 'Calendar link',
	submit: 'Make the link'
};

const addressIn = (feed: string, key: string) => ({ Address: `${feed}/${key}.ics` });

class LinkCalendar extends Admin.Action('LinkCalendar', {
	...calendar,
	command: LinkRoom,
	on: Room,
	given: { roomId: 'id', keyHash: Admin.NewKey },
	text: ({ name }) => `Anyone with the link will see the bookings of ${name}, without signing in.`,
	answer: ({ feed }, key) => ({
		text: 'Add this address to a calendar app. The bookings of the room will show up there. Copy it now, it is shown only once.',
		values: addressIn(feed, key)
	}),
	refusals: { RoomMissing: missing }
}) {}

class LinkCalendars extends Admin.Action('LinkCalendars', {
	...calendar,
	command: LinkEveryRoom,
	given: { keyHash: Admin.NewKey },
	text: () => 'Anyone with the link will see the bookings of every room, without signing in.',
	answer: ({ feed }, key) => ({
		title: 'Calendar link of all rooms',
		text: 'Add this address to a calendar app. The bookings of every room will show up there. Copy it now, it is shown only once.',
		values: addressIn(feed, key)
	})
}) {}

class Requests extends Admin.Lens('Requests', {
	schema: Request,
	reads: { list: RequestPage, total: RequestCount, lastPage: RequestLastPage },
	right: MayListBookings,
	record: { of: Room, by: 'roomId' },
	help: 'Rooms that somebody has asked for.',
	list: ['roomId', 'start', 'personId'],
	sort: { by: 'start' },
	search: true,
	filters: ['start', 'personId'],
	actions: [Close]
}) {}

const from = Records.ByHand({
	...RoomRules,
	aggregate: RoomRecord,
	record: ({ room }) => room,
	choosable: { status: 'open' }
});

class OnRepair extends Records.Filter('Repairs', {
	from,
	has: { repair: { of: () => RepairRecord, through: 'roomId' } },
	choices: {
		open: { title: 'Still to do', where: () => ({ repair: true }) },
		none: { title: 'None', where: () => ({ repair: false }) }
	}
}) {}

export class Rooms extends Records.Resource('Rooms', {
	from,
	right: MayOpenRooms,
	title: 'name',
	copies: true,
	search: ['name', 'title', 'description'],
	filters: ['type', 'icom', 'status', 'rate', OnRepair],
	open: { status: ['open'] },
	sorts: ['name', 'capacity', 'rate'],
	list: ['name', 'capacity', 'icom', 'rate', 'type', 'longestBooking', 'status'],
	editInList: ['capacity', 'type'],
	detail: [
		'name',
		'status',
		'capacity',
		'type',
		'craft',
		'locationId',
		'icom',
		'rate',
		'priceFactor',
		'title',
		'description',
		'equipment',
		'notes',
		'bookable',
		'shortestBooking',
		'longestBooking',
		'slot',
		'notice',
		'pause',
		'opensAt',
		'closesAt',
		'needsConfirmation',
		'confirmFrom',
		'id'
	],
	sections: {
		Texts: ['title', 'description', 'equipment', 'notes'],
		'Booking rules': {
			fields: [
				'bookable',
				'shortestBooking',
				'longestBooking',
				'slot',
				'notice',
				'pause',
				'opensAt',
				'closesAt',
				'needsConfirmation',
				'confirmFrom'
			],
			when: { bookable: [true] },
			otherwise: 'Not in use: members cannot book.'
		}
	},
	lists: [
		{ of: () => Bookings, through: 'roomId' },
		{ of: () => Repairs, through: 'roomId' }
	],
	create: Create,
	update: Edit,
	links: [
		{ title: 'Room on the website', href: ({ id }) => websiteOf(`rooms/${id}`) },
		{ title: 'Website', href: websiteOf('rooms') }
	],
	actions: [LinkCalendar, LinkCalendars, Close],
	lenses: [Requests]
}) {}

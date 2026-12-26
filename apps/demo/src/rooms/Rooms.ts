import * as Admin from '#repo/core';
import { MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Bookings } from '../bookings/Bookings.ts';
import { Records } from '../records.ts';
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
	title: 'Close room',
	dismiss: 'Keep open',
	when: { status: ['open'] },
	blockedBy: blocksClosing,
	given: { roomId: 'id' },
	sets: { status: 'closed' },
	text: ({ name }) => `New bookings can no longer choose ${name}. Its bookings stay.`,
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

export class Rooms extends Records.Resource('Rooms', {
	from: Records.ByHand({
		...RoomRules,
		aggregate: RoomRecord,
		record: ({ room }) => room,
		choosable: { status: 'open' }
	}),
	right: MayOpenRooms,
	title: 'name',
	search: ['name', 'title', 'description'],
	filters: ['type', 'icom', 'status'],
	sorts: ['name', 'capacity', 'rate'],
	list: ['name', 'capacity', 'icom', 'rate', 'type', 'longestBooking', 'status'],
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
	actions: [Close]
}) {}

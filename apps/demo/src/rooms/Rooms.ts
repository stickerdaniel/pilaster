import * as Admin from '#repo/core';
import { MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Bookings } from '../bookings/Bookings.ts';
import { Room } from '../directory.ts';
import { Records } from '../records.ts';
import { Repairs } from '../repairs/Repairs.ts';
import { AddRoom, blocksClosing, ChangeRoom, CloseRoom, RoomRecord, RoomRules } from '../room.ts';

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
	filters: ['icom', 'status'],
	sorts: ['name', 'capacity', 'rate'],
	list: ['name', 'capacity', 'icom', 'rate', 'status'],
	detail: ['name', 'status', 'capacity', 'icom', 'rate', 'title', 'description', 'notes', 'id'],
	lists: [
		{ of: () => Bookings, through: 'roomId' },
		{ of: () => Repairs, through: 'roomId' }
	],
	create: Create,
	update: Edit,
	actions: [Close]
}) {}

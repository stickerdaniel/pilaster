import * as Admin from '#repo/core';
import { CurrentPerson, MayChangeRooms, MayOpenRooms } from '../acting.ts';
import { Room } from '../directory.ts';
import { AddRoom, ChangeRoom, CloseRoom } from '../room.ts';
import { RoomActions, RoomCount, RoomDetails, RoomLastPage, RoomPage } from './queries.ts';

const missing = { current: () => null, text: () => 'This room is gone.' } as const;

class Create extends Admin.Action('Create', {
	command: AddRoom,
	right: MayChangeRooms,
	title: 'Create room',
	given: { roomId: Admin.CommandId },
	saves: ({ room }) => room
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
	blockedBy: ['IntercomRings'],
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

export class Rooms extends Admin.Resource('Rooms', {
	schema: Room,
	right: MayOpenRooms,
	reads: {
		list: RoomPage,
		total: RoomCount,
		lastPage: RoomLastPage,
		record: RoomDetails,
		available: RoomActions
	},
	title: 'name',
	search: ['name'],
	filters: ['icom', 'status'],
	sorts: ['name', 'capacity', 'rate'],
	list: ['name', 'capacity', 'icom', 'rate', 'status'],
	detail: ['name', 'status', 'capacity', 'icom', 'rate', 'notes', 'id'],
	person: CurrentPerson,
	access: { rate: ({ person }) => (person.role === 'reception' ? 'hidden' : 'open') },
	create: Create,
	update: Edit,
	actions: [Close]
}) {}

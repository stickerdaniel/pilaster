import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import * as Admin from '#repo/core';
import { FieldClosed } from '#repo/source-domain';
import { acting, ActingPerson, MayChangeRooms } from './acting.ts';
import { Room, RoomAdded, RoomChanged, RoomClosed } from './directory.ts';
import { Records } from './records.ts';

export const RoomRules = Records.Rules({
	schema: Room,
	access: { rate: { hidden: ({ person }) => person.role === 'reception' } }
});

class RoomExists extends Domain.Rejection('RoomExists') {}
class RoomMissing extends Domain.Rejection('RoomMissing') {}
class RoomIsClosed extends Domain.Rejection('RoomIsClosed') {}
class IntercomRings extends Domain.Rejection('IntercomRings') {}

const editable = Struct.omit(Room.fields, ['id', 'status']);
const written = { ...editable, name: editable.name.check(Schema.isTrimmed(), Schema.isNonEmpty()) };
const changes = Admin.changesOf(written);
const { title, description } = changes;
const answer = { reply: { room: Schema.NullOr(Room) } };

export class AddRoom extends Domain.Command('AddRoom', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { roomId: Schema.String, ...written, title, description },
	events: [RoomAdded],
	rejects: [RoomExists, FieldClosed],
	...answer
}) {}

export class ChangeRoom extends Domain.Command('ChangeRoom', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { roomId: Schema.String, changes: Schema.Struct(changes) },
	events: [RoomChanged],
	rejects: [RoomMissing, FieldClosed],
	...answer
}) {}

export class CloseRoom extends Domain.Command('CloseRoom', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { roomId: Schema.String },
	events: [RoomClosed],
	rejects: [RoomMissing, RoomIsClosed, IntercomRings]
}) {}

export const blocksClosing = ({ icom }: Room) => (icom ? new IntercomRings() : undefined);

export class RoomRecord extends Domain.Aggregate('Room', {
	id: Schema.String,
	state: Schema.NullOr(Room),
	initial: null,
	commands: [AddRoom, ChangeRoom, CloseRoom],
	keyOf: ({ roomId }) => roomId,
	decide: {
		AddRoom: Effect.fn(function* (known, input) {
			if (known) return yield* new RoomExists();
			const { roomId, name, capacity, icom, rate, notes } = input;
			const title = { de: '', ...input.title, en: input.title?.en || name };
			const description = { en: '', de: '', ...input.description };
			const written = { name, title, capacity, icom, rate, description, notes };
			yield* RoomRules.checkOpen(null, written);
			const room = { id: roomId, ...written, status: 'open' } as const;
			return [new RoomAdded({ room, by: yield* acting })];
		}),
		ChangeRoom: Effect.fn(function* (room, { changes }) {
			if (!room) return yield* new RoomMissing();
			yield* RoomRules.checkOpen(room, changes);
			const title = { ...room.title, ...changes.title };
			const description = { ...room.description, ...changes.description };
			const changed = { ...room, ...changes, title, description };
			return [new RoomChanged({ room: changed, by: yield* acting })];
		}),
		CloseRoom: Effect.fn(function* (room) {
			if (!room) return yield* new RoomMissing();
			if (room.status === 'closed') return yield* new RoomIsClosed();
			const blocked = blocksClosing(room);
			if (blocked) return yield* blocked;
			return [new RoomClosed({ room: { ...room, status: 'closed' }, by: yield* acting })];
		})
	},
	evolve: {
		RoomAdded: (_, { room }) => room,
		RoomChanged: (_, { room }) => room,
		RoomClosed: (_, { room }) => room
	},
	reply: {
		AddRoom: (room) => ({ room }),
		ChangeRoom: (room) => ({ room })
	}
}) {}

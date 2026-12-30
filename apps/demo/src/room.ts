import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import * as Admin from '#repo/core';
import { FieldClosed, RecordUnfit, ReferenceRefused } from '#repo/source-domain';
import { acting, ActingPerson, MayChangeRooms } from './acting.ts';
import { Actor } from './directory.ts';
import { LocationRecord } from './locations/Locations.ts';
import { Records } from './records.ts';

const Languages = Admin.Languages({ en: 'English', de: 'German' });

const Title = Schema.String.check(Schema.isMaxLength(60));
const Formatted = Schema.String.check(Schema.isMaxLength(2000)).annotate({
	admin: { kind: 'markdown' }
});

const RoomType = Admin.Choice({
	studio: 'Photo studio',
	workshop: 'Workshop',
	meeting: 'Meeting room',
	lab: 'Test lab'
});
const Craft = Admin.Choice({
	wood: 'Woodwork',
	metal: 'Metalwork',
	textile: 'Sewing and printing',
	electronics: 'Electronics'
});
const RoomStatus = Schema.Literals(['open', 'closed']);

export const between = (minimum: number, maximum: number) =>
	Schema.Int.check(
		Schema.isBetween(
			{ minimum, maximum },
			{ message: `Enter a whole number from ${minimum} to ${maximum}.` }
		)
	);

const minutes = (minimum: number, maximum: number, message: string) =>
	Schema.Int.check(Schema.isBetween({ minimum, maximum }, { message }));
const DURATION = { kind: 'duration', unit: 'minutes' } as const;

const TimeOfDay = Schema.NullOr(Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)));
const OPENING = { kind: 'time', whenEmpty: 'Open all day' } as const;

export const unless = <S extends Schema.Top>(schema: S, known: S['Encoded']) =>
	schema.pipe(Schema.withDecodingDefaultKey(Effect.succeed(known)));

export const Room = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	name: Schema.String.check(Schema.isMaxLength(60)),
	capacity: between(1, 500),
	type: unless(RoomType, 'meeting'),
	craft: unless(
		Schema.NullOr(Craft).annotate({
			title: 'Type of workshop',
			admin: { help: 'Leave empty when the room is no workshop.' }
		}),
		null
	),
	locationId: unless(
		Schema.NullOr(Schema.String).pipe(Admin.refersTo(() => LocationRecord.schema)),
		null
	),
	icom: Schema.Boolean.annotate({ title: 'Intercom' }),
	rate: Schema.NullOr(between(0, 1000)).annotate({
		title: 'Coins per hour',
		admin: { help: 'Leave empty when the room is free.' }
	}),
	priceFactor: unless(
		Schema.Number.check(
			Admin.isDecimal(2),
			Schema.isBetween({ minimum: 0.1, maximum: 10 }, { message: 'Enter a number from 0.1 to 10.' })
		).annotate({
			admin: { help: 'The coins of a booking are multiplied by it, such as 1.25.' }
		}),
		1
	),
	title: Languages.text(Title, { en: Title.check(Schema.isTrimmed(), Schema.isNonEmpty()) }),
	description: Languages.text(Formatted),
	equipment: unless(Languages.text(Formatted), { en: '', de: '' }),
	notes: Schema.String.check(Schema.isMaxLength(1000)).annotate({ admin: { kind: 'longText' } }),
	bookable: unless(
		Schema.Boolean.annotate({
			title: 'Bookable by members',
			admin: { help: 'The office can book every open room.' }
		}),
		true
	),
	shortestBooking: unless(
		minutes(5, 1440, 'Enter a length from 5 min to 1 d.').annotate({ admin: DURATION }),
		15
	),
	longestBooking: unless(
		minutes(5, 10_080, 'Enter a length from 5 min to 7 d.').annotate({ admin: DURATION }),
		1440
	),
	slot: unless(
		minutes(5, 240, 'Enter a length from 5 min to 4 h.').annotate({
			title: 'Slot length',
			admin: {
				...DURATION,
				help: 'Bookings start and end on a multiple of it. It will stay as it is once the room exists.'
			}
		}),
		15
	),
	notice: unless(
		minutes(-60, 43_200, 'Enter a length from -1 h to 30 d.').annotate({
			title: 'Time before a booking',
			admin: {
				...DURATION,
				help: 'How long ahead members have to book. With -15 min they can still book 15 min after the start.'
			}
		}),
		0
	),
	pause: unless(
		minutes(0, 480, 'Enter a length from 0 min to 8 h.').annotate({
			title: 'Time between two bookings',
			admin: DURATION
		}),
		0
	),
	opensAt: unless(
		TimeOfDay.annotate({
			title: 'Opening time',
			admin: { ...OPENING, help: 'Leave both times empty when the room is open all day.' }
		}),
		null
	),
	closesAt: unless(TimeOfDay.annotate({ title: 'Closing time', admin: OPENING }), null),
	needsConfirmation: unless(
		Schema.Boolean.annotate({
			title: 'Has to be confirmed',
			admin: { help: 'The office confirms the bookings of members.' }
		}),
		false
	),
	confirmFrom: unless(
		Schema.NullOr(between(1, 365)).annotate({
			title: 'Days ahead to confirm from',
			admin: {
				help: 'Only a booking that is this many days ahead or more has to be confirmed. Leave empty for every booking.'
			}
		}),
		null
	),
	status: RoomStatus.annotate({ admin: { as: 'badge', variants: { open: 'success' } } })
});
export type Room = typeof Room.Type;

const both = (issue: string, ...fields: ReadonlyArray<keyof Room>) =>
	fields.map((field) => ({ path: [field], issue }));

const Consistent = Room.check(
	Schema.makeFilter(
		({ shortestBooking, longestBooking }) =>
			shortestBooking <= longestBooking ||
			both(
				'The shortest booking cannot be longer than the longest one.',
				'shortestBooking',
				'longestBooking'
			)
	),
	Schema.makeFilter(({ opensAt, closesAt }) => {
		if (opensAt === null && closesAt === null) return true;
		if (opensAt === null || closesAt === null)
			return both('Enter both times, or leave both empty.', 'opensAt', 'closesAt');
		return (
			opensAt < closesAt || both('The room has to open before it closes.', 'opensAt', 'closesAt')
		);
	})
);

const snapshot = { room: Room, by: Actor };
export class RoomAdded extends Domain.Event('RoomAdded', snapshot) {}
export class RoomChanged extends Domain.Event('RoomChanged', snapshot) {}
export class RoomClosed extends Domain.Event('RoomClosed', snapshot) {}

export const RoomRules = Records.Rules({
	schema: Room,
	checks: Admin.checksOf(Consistent),
	access: { rate: { hidden: ({ person }) => person.role === 'reception' } }
});

class RoomExists extends Domain.Rejection('RoomExists') {}
export class RoomMissing extends Domain.Rejection('RoomMissing') {}
class RoomIsClosed extends Domain.Rejection('RoomIsClosed') {}
class IntercomRings extends Domain.Rejection('IntercomRings') {}

const editable = Struct.omit(Room.fields, ['id', 'status']);
const written = { ...editable, name: editable.name.check(Schema.isTrimmed(), Schema.isNonEmpty()) };
const changes = Admin.changesOf(written);
const answer = { reply: { room: Schema.NullOr(Room) } };

export class AddRoom extends Domain.Command('AddRoom', {
	middleware: [ActingPerson, MayChangeRooms],
	input: {
		roomId: Schema.String,
		...changes,
		...Struct.pick(written, ['name', 'capacity', 'icom', 'rate', 'notes'])
	},
	events: [RoomAdded],
	rejects: [RoomExists, FieldClosed, ReferenceRefused, RecordUnfit],
	...answer
}) {}

export class ChangeRoom extends Domain.Command('ChangeRoom', {
	middleware: [ActingPerson, MayChangeRooms],
	input: { roomId: Schema.String, changes: Schema.Struct(Struct.omit(changes, ['slot'])) },
	events: [RoomChanged],
	rejects: [RoomMissing, FieldClosed, ReferenceRefused, RecordUnfit],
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
	commands: [CloseRoom],
	events: [RoomAdded, RoomChanged],
	keyOf: ({ roomId }) => roomId,
	decide: {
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
	}
}) {}

const placed = { record: RoomRecord, location: LocationRecord };

const keysOf = (roomId: string, locationId: string | null | undefined) => ({
	record: roomId,
	location: typeof locationId === 'string' ? [locationId] : []
});

export class RoomAddition extends Domain.Decision(AddRoom, {
	reads: placed,
	keyOf: ({ roomId, locationId }) => keysOf(roomId, locationId),
	decide: Effect.fn(function* ({ record, location: [locationId] }, { roomId, ...sent }) {
		if (record.state) return yield* new RoomExists();
		const room = yield* Effect.orDie(
			Schema.decodeEffect(Room)({
				...sent,
				id: roomId,
				title: { de: '', ...sent.title, en: sent.title?.en || sent.name },
				description: { en: '', de: '', ...sent.description },
				equipment: { en: '', de: '', ...sent.equipment },
				status: 'open'
			})
		);
		yield* RoomRules.checkOpen(null, room);
		yield* RoomRules.checkChosen({ locationId });
		yield* RoomRules.checkFit(null, room, sent);
		return [record.record(new RoomAdded({ room, by: yield* acting }))];
	}),
	reply: (_, [added]) => ({ room: added?.room ?? null })
}) {}

export class RoomEdit extends Domain.Decision(ChangeRoom, {
	reads: placed,
	keyOf: ({ roomId, changes }) => keysOf(roomId, changes.locationId),
	decide: Effect.fn(function* ({ record, location: [locationId] }, { changes }) {
		const room = record.state;
		if (!room) return yield* new RoomMissing();
		yield* RoomRules.checkOpen(room, changes);
		if (changes.locationId !== room.locationId) yield* RoomRules.checkChosen({ locationId });
		const changed = {
			...room,
			...changes,
			title: { ...room.title, ...changes.title },
			description: { ...room.description, ...changes.description },
			equipment: { ...room.equipment, ...changes.equipment }
		};
		yield* RoomRules.checkFit(room, changed, changes);
		return [record.record(new RoomChanged({ room: changed, by: yield* acting }))];
	}),
	reply: (_, [changed]) => ({ room: changed?.room ?? null })
}) {}

import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import { Available, HistoryEntry } from '#repo/core';
import { ActingPerson, MayOpenRooms } from '../acting.ts';
import { Room, RoomStatus } from '../directory.ts';
import { CursorRefused, PageSize } from '../queries.ts';
import { IntercomRings, RoomDetail } from '../room.ts';
import { DirectoryIndex } from '../tables.ts';

export class FieldUnseen extends Domain.Rejection('FieldUnseen', { field: Schema.String }) {}

const middleware = [ActingPerson, MayOpenRooms] as const;
const filter = {
	search: Schema.String,
	icom: Schema.NullOr(Schema.Boolean),
	status: Schema.NullOr(RoomStatus)
};
const sort = {
	sortBy: Schema.Literals(['name', 'capacity', 'rate']),
	descending: Schema.Boolean
};
const Cursor = Schema.NullOr(Schema.String);

const RoomRow = Schema.Struct({
	...Room.fields,
	available: Schema.Struct({
		...Available(['Edit']).fields,
		...Available(['Close'], IntercomRings).fields
	})
});
export type RoomRow = typeof RoomRow.Type;

export class RoomPage extends Domain.Query('RoomPage', {
	middleware,
	input: { ...filter, ...sort, after: Cursor, take: PageSize },
	success: Schema.Struct({ entries: Schema.Array(RoomRow), previous: Cursor, next: Cursor }),
	rejects: [CursorRefused, FieldUnseen],
	waitsFor: [DirectoryIndex]
}) {}

export class RoomCount extends Domain.Query('RoomCount', {
	middleware,
	input: filter,
	success: Schema.Int,
	rejects: [FieldUnseen],
	waitsFor: [DirectoryIndex]
}) {}

export class RoomLastPage extends Domain.Query('RoomLastPage', {
	middleware,
	input: { ...filter, ...sort, take: PageSize },
	success: Cursor,
	rejects: [FieldUnseen],
	waitsFor: [DirectoryIndex]
}) {}

export class RoomDetails extends Domain.Query('RoomDetails', {
	middleware,
	input: { roomId: Schema.String },
	success: Schema.NullOr(Schema.Struct({ ...RoomRow.fields, history: Schema.Array(HistoryEntry) })),
	waitsFor: [RoomDetail]
}) {}

export class RoomActions extends Domain.Query('RoomActions', {
	middleware,
	success: Available(['Create'])
}) {}

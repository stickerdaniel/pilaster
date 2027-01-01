import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import * as Admin from '#repo/core';
import { CursorRefused } from '#repo/source-domain';
import { ActingPerson, MayListBookings, MayOpenRooms } from '../acting.ts';
import { Booking } from '../booking.ts';
import { BookingIndex, DirectoryIndex } from '../indexes.ts';

export const Request = Schema.Struct(
	Struct.pick(Booking.fields, ['id', 'roomId', 'start', 'personId'])
);

const asked = {
	middleware: [ActingPerson, MayListBookings, MayOpenRooms],
	waitsFor: [BookingIndex, DirectoryIndex]
} as const;
const filtered = {
	search: Schema.String,
	filters: Schema.Struct({
		start: Admin.filterOf(Request.fields.start),
		personId: Admin.filterOf(Request.fields.personId)
	})
};
const listing = {
	...filtered,
	sort: Schema.Struct({ by: Schema.Literal('start'), descending: Schema.Boolean }),
	take: Admin.PageSize
};
const Cursor = Schema.NullOr(Schema.String);

export class RequestPage extends Domain.Query('RequestPage', {
	...asked,
	input: { ...listing, after: Admin.After },
	success: Admin.LensPage(Request),
	rejects: [CursorRefused]
}) {}

export class RequestCount extends Domain.Query('RequestCount', {
	...asked,
	input: filtered,
	success: Schema.Int
}) {}

export class RequestLastPage extends Domain.Query('RequestLastPage', {
	...asked,
	input: listing,
	success: Cursor
}) {}

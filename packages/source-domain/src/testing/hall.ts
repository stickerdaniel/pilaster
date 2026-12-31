import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { MayBorrow, Records } from './workshop.ts';

const Building = Schema.Struct({ id: Schema.String, name: Schema.String });
export class BuildingRecord extends Records.Aggregate('Building', {
	schema: Building,
	right: MayBorrow
}) {}

const Room = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema)),
	state: Admin.Choice({ open: 'Open', closed: 'Closed' }),
	secret: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});
export class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false })
}) {}

const Meal = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	buildingId: Schema.String,
	roomId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)))
});
export const Booking = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	buildingId: Schema.String.pipe(Admin.refersTo(() => BuildingRecord.schema)),
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)),
	spareId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema))),
	meals: Admin.Parts(Meal, { title: 'name', most: 5 })
});

export class BookingRecord extends Records.Aggregate('Booking', {
	schema: Booking,
	right: MayBorrow,
	offers: {
		roomId: {
			follows: ['buildingId'],
			where: ({ record }) => ({ state: 'open', buildingId: record.buildingId })
		},
		spareId: { where: () => ({ state: 'open' }) },
		'meals.roomId': {
			follows: ['buildingId'],
			where: ({ record }) => ({ buildingId: record.buildingId, state: 'open' })
		}
	}
}) {}

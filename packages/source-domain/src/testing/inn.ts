import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import type { RecordStore } from '../index.ts';
import { carry, guardsLive, MayBorrow, MaySeeShelves, Records, type PersonId } from './workshop.ts';

const used = Schema.String.annotate({ admin: { offersUsed: true } });

const Guest = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	city: Schema.NullOr(used),
	street: used.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	allergy: used.pipe(Schema.withDecodingDefaultKey(Effect.succeed(''))),
	host: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('ada'))),
	secret: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))
});
class GuestRecord extends Records.Aggregate('Guest', {
	schema: Guest,
	right: MayBorrow,
	sees: ({ role }) => (role === 'staff' ? {} : { secret: false }),
	access: {
		allergy: { hidden: ({ person }) => person.role !== 'staff' },
		street: { hidden: ({ person, values }) => person.role !== 'staff' && values.host !== person.id }
	}
}) {}
class Guests extends Records.Resource('Guests', {
	from: GuestRecord,
	right: { list: MaySeeShelves, record: MayBorrow },
	title: 'name',
	search: ['city']
}) {}

const Room = Schema.Struct({ id: Schema.String, name: Schema.String });
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: MayBorrow
}) {}
class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const Stay = Schema.Struct({
	guestId: Schema.String.pipe(Admin.refersTo(() => GuestRecord.schema)),
	roomId: Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema)),
	wish: used
});
class StayRecord extends Records.Link('Stay', {
	schema: Stay,
	between: ['guestId', 'roomId'],
	right: MayBorrow
}) {}
class Stays extends Records.Resource('Stays', { from: StayRecord, right: MayBorrow }) {}

const resources = Records.all(Guests, Rooms, Stays);
class Inn extends Domain.Model('Inn', resources) {}
class InnApi extends Domain.Api('InnApi', { model: Inn }) {}

export const openInn = Effect.fn(function* (store: Layer.Layer<RecordStore>) {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Inn.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.merge(store, guardsLive))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	return (person: PersonId) =>
		Effect.provideContext(Effect.provide(InnApi.clientInProcess, carry(person)), context);
});

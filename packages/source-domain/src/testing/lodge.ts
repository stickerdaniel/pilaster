import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schema from 'effect/Schema';
import * as Admin from '#repo/core/internal';
import { RecordStore } from '../index.ts';
import { RunPace } from '../run-live.ts';
import { carry, guardsLive, MayBorrow, MaySeeShelves, Records, type PersonId } from './workshop.ts';

const Room = Schema.Struct({ id: Schema.String, floor: Schema.Int });
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: MayBorrow
}) {}
const refersToRoom = Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema));
const Repair = Schema.Struct({ id: Schema.String, roomId: refersToRoom, urgent: Schema.Boolean });
class RepairRecord extends Records.Aggregate('Repair', {
	schema: Repair,
	right: MayBorrow
}) {}
const Stay = Schema.Struct({
	id: Schema.String,
	guest: Schema.String,
	day: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
	nights: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
	secret: Schema.Boolean,
	roomId: Schema.NullOr(refersToRoom),
	nextId: Schema.NullOr(refersToRoom),
	spareId: Schema.NullOr(refersToRoom)
});
export class StayRecord extends Records.Aggregate('Stay', {
	schema: Stay,
	right: MayBorrow,
	sees: ({ id }) => (id === 'bo' ? { secret: false } : {}),
	when: { nights: { while: { day: [false] }, else: 0 } },
	offers: {
		roomId: {
			follows: ['nights'],
			has: { taken: { through: 'roomId' } },
			where: () => ({ taken: false })
		},
		nextId: {
			follows: ['nights'],
			has: {
				broken: {
					of: () => RepairRecord,
					through: 'roomId',
					where: ({ record }) => (record.nights > 1 ? {} : { urgent: true })
				}
			},
			where: () => ({ broken: false })
		},
		spareId: {
			has: { taken: { through: 'roomId' } },
			where: () => ({ taken: false })
		}
	}
}) {}

const Key = Schema.Struct({
	stay: Schema.String.pipe(Admin.refersTo(() => StayRecord.schema)),
	room: refersToRoom,
	copies: Schema.Int
});
class KeyRecord extends Records.Link('Key', {
	schema: Key,
	between: ['stay', 'room'],
	right: MayBorrow,
	offers: {
		room: {
			has: { handed: { through: 'room', where: () => ({ copies: { gt: 0 } }) } },
			where: () => ({ handed: false })
		}
	}
}) {}

class Rooms extends Records.Resource('Rooms', {
	from: RoomRecord,
	right: MayBorrow,
	title: 'id'
}) {}
class Repairs extends Records.Resource('Repairs', {
	from: RepairRecord,
	right: MayBorrow,
	title: 'id'
}) {}
class Stays extends Records.Resource('Stays', {
	from: StayRecord,
	right: { list: MaySeeShelves, record: MayBorrow },
	title: 'guest',
	filters: ['roomId'],
	imports: { right: MayBorrow, by: 'guest' }
}) {}

class Keys extends Records.Resource('Keys', { from: KeyRecord, right: MayBorrow }) {}

export const LODGINGS = [Rooms, Repairs, Stays, Keys] as const;
const resources = Records.all(...LODGINGS);
class Lodge extends Domain.Model('Lodge', resources) {}
class LodgeApi extends Domain.Api('LodgeApi', { model: Lodge }) {}

export const openLodge = Effect.fn(function* (
	store: Layer.Layer<RecordStore> = RecordStore.layerMemory,
	pace: Partial<typeof RunPace.Service> = {}
) {
	const paced = Layer.effect(
		RunPace,
		Effect.map(RunPace, (usual) => ({ ...usual, ...pace }))
	);
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Lodge.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.mergeAll(store, guardsLive, paced))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		LodgeApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provide(context));
	const [ada, bo, pia] = yield* Effect.all([as('ada'), as('bo'), as('pia')]);
	return { ada, bo, pia };
});
export type LodgeClient = Effect.Success<ReturnType<typeof openLodge>>['ada'];

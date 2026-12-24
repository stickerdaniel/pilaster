import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { connect } from './connect.ts';

const RoomId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand('RoomId'));
const Room = Schema.Struct({ id: RoomId, name: Schema.String });
const KNOWN = RoomId.make('0192f4a4-7c5e-7cc3-98c5-3a1f0a6f7a01');
const UNKNOWN = '0192f4a4-7c5e-7cc3-98c5-3a1f0a6f7a02';

class MayRead extends RpcMiddleware.Service<MayRead>()('MayRead') {}
const Cursor = Schema.NullOr(Schema.String);
const guarded = { middleware: [MayRead] } as const;
class RoomPage extends Domain.Query('RoomPage', {
	...guarded,
	success: Schema.Struct({ entries: Schema.Array(Room), previous: Cursor, next: Cursor })
}) {}
class RoomCount extends Domain.Query('RoomCount', { ...guarded, success: Schema.Int }) {}
class RoomLastPage extends Domain.Query('RoomLastPage', { ...guarded, success: Cursor }) {}
class RoomRecord extends Domain.Query('RoomRecord', {
	...guarded,
	input: { roomId: RoomId },
	success: Schema.NullOr(Room)
}) {}

const queries = [RoomPage, RoomCount, RoomLastPage, RoomRecord] as const;
class House extends Domain.Model('House', { aggregates: [], queries }) {}
class HouseApi extends Domain.Api('HouseApi', { model: House }) {}

const Rooms = Admin.Resource('Rooms', {
	schema: Room,
	title: 'name',
	right: MayRead,
	reads: { list: RoomPage, total: RoomCount, lastPage: RoomLastPage, record: RoomRecord }
});

const house = connect(HouseApi);
const rowOf = (record: typeof Room.Type) => ({ record, labels: {}, available: {} });
const rooms = house.source(Rooms, {
	list: () => ({}),
	total: () => ({}),
	lastPage: () => ({}),
	record: (roomId) => ({ roomId }),
	row: rowOf,
	found: (record) => ({ ...rowOf(record), removed: false, history: [] })
});

const room = { id: KNOWN, name: 'Amber Studio' };
const handlers = Layer.mergeAll(
	RoomPage.toLayer(
		Effect.succeed(() => Effect.succeed({ entries: [room], previous: null, next: null }))
	),
	RoomCount.toLayer(Effect.succeed(() => Effect.succeed(1))),
	RoomLastPage.toLayer(Effect.succeed(() => Effect.succeed(null))),
	RoomRecord.toLayer(Effect.succeed(({ roomId }) => Effect.succeed(roomId === KNOWN ? room : null)))
);
const connected = house.layer.pipe(
	Layer.provide(HouseApi.layerClientInProcess),
	Layer.provide(House.layer(handlers)),
	Layer.provide([Domain.InMemory, Layer.succeed(MayRead, (effect) => effect)])
);

test('an id the schema of the resource refuses answers like one nobody has', async () => {
	const names = await Effect.forEach([KNOWN, UNKNOWN, 'abc'], (id) =>
		Effect.map(
			Effect.flatMap(rooms, (source) => source.get(id)),
			(found) => Option.getOrNull(Option.map(found, ({ record }) => record.name))
		)
	).pipe(Effect.provide(connected), Effect.runPromise);
	expect(names).toEqual(['Amber Studio', null, null]);
});

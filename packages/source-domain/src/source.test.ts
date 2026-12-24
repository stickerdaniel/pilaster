import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core';
import { connect } from './connect.ts';

const RoomId = Schema.StringFromUriComponent.check(Schema.isMaxLength(5)).pipe(
	Schema.brand('RoomId')
);
const Room = Schema.Struct({ id: RoomId, name: Schema.String });
const stored = ['a b', 'a%20b', '100%'].map((id) => ({
	id: RoomId.make(id),
	name: `Room <${id}>`
}));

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

const handlers = Layer.mergeAll(
	RoomPage.toLayer(
		Effect.succeed(() => Effect.succeed({ entries: stored, previous: null, next: null }))
	),
	RoomCount.toLayer(Effect.succeed(() => Effect.succeed(stored.length))),
	RoomLastPage.toLayer(Effect.succeed(() => Effect.succeed(null))),
	RoomRecord.toLayer(
		Effect.succeed(({ roomId }) => Effect.succeed(stored.find(({ id }) => id === roomId) ?? null))
	)
);
const connected = house.layer.pipe(
	Layer.provide(HouseApi.layerClientInProcess),
	Layer.provide(House.layer(handlers)),
	Layer.provide([Domain.InMemory, Layer.succeed(MayRead, (effect) => effect)])
);

const opened = (ids: readonly string[]) =>
	Effect.flatMap(rooms, (source) =>
		Effect.forEach(ids, (id) =>
			Effect.map(source.get(id), (found) =>
				Option.getOrNull(Option.map(found, ({ record }) => record.name))
			)
		)
	).pipe(Effect.provide(connected), Effect.runPromise);

test('the id of a listed record opens that record, also when it looks encoded', async () => {
	expect(await opened(stored.map(({ id }) => id))).toEqual(stored.map(({ name }) => name));
});

test('an id the schema of the resource refuses answers like one nobody has', async () => {
	expect(await opened(['none', 'too long'])).toEqual([null, null]);
});

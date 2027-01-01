import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordStore } from './index.ts';
import { rowOf } from './testing/files.ts';
import { carry, guardsLive, MayBorrow, Records } from './testing/workshop.ts';

const Room = Schema.Struct({ id: Schema.String });
class RoomRecord extends Records.Aggregate('Room', {
	schema: Room,
	right: MayBorrow
}) {}
const room = Schema.String.pipe(Admin.refersTo(() => RoomRecord.schema));
const changes = Schema.NullOr(Schema.String);
const whenFree = { has: { taken: { through: 'room' } }, where: () => ({ taken: false }) } as const;

const Stay = Schema.Struct({ id: Schema.String, changes, room });
class StayRecord extends Records.Aggregate('Stay', {
	schema: Stay,
	right: MayBorrow,
	offers: { room: whenFree }
}) {}
const Key = Schema.Struct({
	stay: Schema.String.pipe(Admin.refersTo(() => StayRecord.schema)),
	room,
	changes
});
class KeyRecord extends Records.Link('Key', {
	schema: Key,
	between: ['stay', 'room'],
	right: MayBorrow,
	offers: { room: whenFree }
}) {}

const from = { right: MayBorrow, title: 'id' } as const;
class Rooms extends Records.Resource('Rooms', { from: RoomRecord, ...from }) {}
class Stays extends Records.Resource('Stays', { from: StayRecord, ...from, imports: MayBorrow }) {}
class Keys extends Records.Resource('Keys', { from: KeyRecord, right: MayBorrow }) {}
const resources = Records.all(Rooms, Stays, Keys);
class Lodge extends Domain.Model('Lodge', resources) {}
class LodgeApi extends Domain.Api('LodgeApi', { model: Lodge }) {}

const ALL = { search: '', filters: {} } as const;
const refused = { _tag: 'ReferenceRefused', chosen: [{ field: 'room', id: 'attic' }] };

const openLodge = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Lodge.layer(resources.layer)),
			Layer.provide(Domain.InMemory),
			Layer.provideMerge(Layer.mergeAll(RecordStore.layerMemory, guardsLive))
		)
	);
	const ada = yield* LodgeApi.clientInProcess.pipe(
		Effect.provide(carry('ada')),
		Effect.provide(context)
	);
	const rooms = yield* Effect.forEach(['attic', 'blue', 'cellar'], (id) => ada.CreateRoom({ id }));
	yield* ada.RoomCount(ALL, { atLeast: rooms.flatMap(({ commits }) => commits) });
	return ada;
});
type LodgeClient = Effect.Success<typeof openLodge>;

const inLodge = <A, E>(scenario: (ada: LodgeClient) => Effect.Effect<A, E>) =>
	Effect.runPromise(Effect.scoped(Effect.flatMap(openLodge, scenario)));

test('a record with a field named changes takes a free room, and a taken one is refused', () =>
	inLodge((ada) =>
		Effect.gen(function* () {
			const { commits } = yield* ada.CreateStay({ id: 'one', changes: 'a word', room: 'attic' });
			yield* ada.StayCount(ALL, { atLeast: commits });
			const second = { id: 'two', changes: 'a word' };
			expect(yield* Effect.flip(ada.CreateStay({ ...second, room: 'attic' }))).toMatchObject(
				refused
			);
			yield* ada.CreateStay({ ...second, room: 'blue' });
			const changed = { id: 'two', revision: 1, changes: { changes: 'another word' } };
			expect(yield* ada.UpdateStay(changed)).toMatchObject({ reply: { record: { revision: 2 } } });
			const moved = { id: 'two', revision: 2, changes: { changes: null, room: 'attic' } };
			expect(yield* Effect.flip(ada.UpdateStay(moved))).toMatchObject(refused);
			const free = { ...moved, changes: { changes: null, room: 'cellar' } };
			expect(yield* ada.UpdateStay(free)).toMatchObject({ reply: { record: { revision: 3 } } });
		})
	));

test('a link with a field named changes takes a free room, and a taken one is refused', () =>
	inLodge((ada) =>
		Effect.gen(function* () {
			yield* ada.CreateStay({ id: 'one', changes: null, room: 'attic' });
			yield* ada.CreateStay({ id: 'two', changes: null, room: 'blue' });
			const key = { room: ['attic'], changes: 'a word' };
			const { commits } = yield* ada.AddKey({ stay: ['one'], ...key });
			yield* ada.KeyCount(ALL, { atLeast: commits });
			expect(yield* Effect.flip(ada.AddKey({ stay: ['two'], ...key }))).toMatchObject(refused);
		})
	));

test('an import with a column named changes takes each free room once', () =>
	inLodge((ada) =>
		Effect.gen(function* () {
			const id = 'import-may';
			const rows = ['attic', 'attic', 'blue'].map((room, at) =>
				rowOf(at + 1, { changes: 'a word', room })
			);
			const file = { file: 'stays.csv', columns: [], rows: rows.length, parts: 1 };
			yield* ada.StayImport({ id, ...file, existing: 'leaveOut' });
			yield* ada.PilasterImportRows({ id, part: 0, rows });
			const ended = yield* ada.PilasterRunAnswer({ id }).pipe(
				Effect.repeat({
					until: ({ stands }) => stands._tag === 'Ended',
					schedule: Schedule.spaced('20 millis')
				}),
				Effect.timeout('20 seconds')
			);
			expect(ended).toMatchObject({ done: 2, leftOut: [{ outcome: 'refused', count: 1 }] });
		})
	));

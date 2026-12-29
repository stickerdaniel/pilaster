import * as Domain from '@alchemy.run/domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { connect } from './connect.ts';

const Room = Schema.Struct({ id: Schema.String, name: Schema.String });
const Visit = Schema.Struct({
	id: Schema.String,
	roomId: Schema.String.pipe(Admin.refersTo(() => Room)),
	day: Schema.String
});

class MayRead extends RpcMiddleware.Service<MayRead>()('MayRead') {}
const Cursor = Schema.NullOr(Schema.String);
const middleware = [MayRead] as const;
const sort = Schema.Struct({ by: Schema.Literal('day'), descending: Schema.Boolean });
class VisitPage extends Domain.Query('VisitPage', {
	middleware,
	input: { sort, take: Schema.Int, after: Cursor },
	success: Admin.LensPage(Visit)
}) {}
class VisitCount extends Domain.Query('VisitCount', { middleware, success: Schema.Int }) {}
class VisitLastPage extends Domain.Query('VisitLastPage', {
	middleware,
	input: { sort, take: Schema.Int },
	success: Cursor
}) {}

const lens = {
	schema: Visit,
	reads: { list: VisitPage, total: VisitCount, lastPage: VisitLastPage },
	record: { of: Room, by: 'roomId' },
	list: ['day'],
	sort: { by: 'day' }
} as const;
class Visits extends Admin.Lens('Visits', lens) {}

const query = <Name extends string>(name: Name) =>
	Domain.Query(name, { middleware, success: Schema.Int });
const Rooms = Admin.Resource('Rooms', {
	schema: Room,
	title: 'name',
	right: MayRead,
	reads: {
		list: query('RoomPage'),
		total: query('RoomCount'),
		lastPage: query('RoomLastPage'),
		record: query('RoomRecord')
	},
	lenses: [Visits]
});

class House extends Domain.Model('House', {
	aggregates: [],
	queries: [VisitPage, VisitCount, VisitLastPage]
}) {}
class HouseApi extends Domain.Api('HouseApi', { model: House }) {}

const asked: object[] = [];
const answers = <Answer>(answer: Answer) =>
	Effect.succeed((input: object) =>
		Effect.sync(() => {
			asked.push(input);
			return answer;
		})
	);
const entries = [{ record: { id: 'v', roomId: 'oak' }, labels: { roomId: 'Oak' } }];
const handlers = Layer.mergeAll(
	VisitPage.toLayer(answers({ entries, previous: null, before: null, next: null })),
	VisitCount.toLayer(answers(1)),
	VisitLastPage.toLayer(answers(null))
);
const connected = connect(HouseApi)
	.lenses(Rooms)
	.pipe(
		Layer.provide(HouseApi.layerClientInProcess),
		Layer.provide(House.layer(handlers)),
		Layer.provide([Domain.InMemory, Layer.succeed(MayRead, (effect) => effect)])
	);

test('each query of a lens gets the words that its input names, and no other', async () => {
	const filtered = { search: 'oak', filters: {} };
	const listing = { ...filtered, sort: { by: 'day', descending: true }, take: 25 };
	const [page, total, last] = await Effect.gen(function* () {
		const source = Context.get(yield* Layer.build(connected), Visits.Source);
		return yield* Effect.all([
			source.list(listing as never, null),
			source.total(filtered),
			source.lastPage(listing as never)
		]);
	}).pipe(Effect.scoped, Effect.runPromise);
	expect(page.entries).toEqual([{ ...entries[0], available: {} }]);
	expect([total, last]).toEqual([1, null]);
	const { sort, take } = listing;
	expect(asked).toEqual([{ sort, take, after: null }, {}, { sort, take }]);
});

test('an Api that lacks a query of a lens is refused by the name of the query', () => {
	class Shed extends Domain.Model('Shed', { aggregates: [], queries: [VisitPage] }) {}
	class ShedApi extends Domain.Api('ShedApi', { model: Shed }) {}
	expect(() => connect(ShedApi).lenses(Rooms)).toThrow(
		'ShedApi does not serve VisitCount\nShedApi does not serve VisitLastPage'
	);
});

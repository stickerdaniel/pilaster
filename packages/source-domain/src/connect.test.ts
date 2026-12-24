import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as RpcMiddleware from 'effect/rpc/RpcMiddleware';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { connect } from './connect.ts';

class NotAllowed extends Schema.TaggedError<NotAllowed>()('NotAllowed', {}) {}
class Closed extends Schema.TaggedError<Closed>()('Closed', {}) {}
class MayList extends RpcMiddleware.Service<MayList>()('MayList', { error: NotAllowed }) {}
class MayOpen extends RpcMiddleware.Service<MayOpen>()('MayOpen', { error: NotAllowed }) {}
class WhileOpen extends RpcMiddleware.Service<WhileOpen>()('WhileOpen', { error: Closed }) {}

class Rooms extends Domain.Query('Rooms', {
	middleware: [WhileOpen, MayList, MayOpen],
	success: Schema.Int
}) {}
class House extends Domain.Model('House', { aggregates: [], queries: [Rooms] }) {}
class HouseApi extends Domain.Api('HouseApi', { model: House }) {}

const house = connect(HouseApi);

const refusalOf = (refusing: 'WhileOpen' | 'MayList' | 'MayOpen') => {
	const guards = Layer.mergeAll(
		Layer.succeed(WhileOpen, (effect) => (refusing === 'WhileOpen' ? new Closed() : effect)),
		Layer.succeed(MayList, (effect) => (refusing === 'MayList' ? new NotAllowed() : effect)),
		Layer.succeed(MayOpen, (effect) => (refusing === 'MayOpen' ? new NotAllowed() : effect))
	);
	return house
		.ask(Rooms, {})
		.pipe(
			Effect.flip,
			Effect.provide(
				house.layer.pipe(
					Layer.provide(HouseApi.layerClientInProcess),
					Layer.provide(House.layer(Rooms.toLayer(Effect.succeed(() => Effect.succeed(3))))),
					Layer.provide([Domain.InMemory, guards])
				)
			),
			Effect.runPromise
		);
};

test('a refusal names the one right whose error it is', async () => {
	expect(await refusalOf('WhileOpen')).toMatchObject({
		_tag: 'Denied',
		rights: ['WhileOpen'],
		error: { _tag: 'Closed' }
	});
});

test.each(['MayList', 'MayOpen'] as const)(
	'a refusal of %s names both rights that refuse with this error',
	async (refusing) => {
		expect(await refusalOf(refusing)).toMatchObject({
			_tag: 'Denied',
			rights: ['MayList', 'MayOpen'],
			error: { _tag: 'NotAllowed' }
		});
	}
);

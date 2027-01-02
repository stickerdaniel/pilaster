import { AlchemyContext } from 'alchemy/AlchemyContext';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { RecordStore } from './store.ts';
import { openShop } from './testing/shop.ts';
import { storeWith } from './testing/store.ts';

const isAway = () => Effect.die('The database is away');
const away = storeWith(({ deletions }) => ({
	eventsInMemory: false,
	journalOf: isAway,
	deletions: { ...deletions, due: isAway }
}))(RecordStore.layerMemory);

const saidWithin2Seconds = <A, E>(
	where: (shop: Effect.Effect<unknown, unknown, Scope.Scope>) => Effect.Effect<A, E, Scope.Scope>
) => {
	const heard: string[] = [];
	return Effect.runPromise(
		where(openShop({ store: away, heard })).pipe(
			Effect.andThen(Effect.sleep('2 seconds')),
			Effect.scoped,
			Effect.map(() => heard.filter((line) => line.startsWith('Nobody could look')))
		)
	);
};

const inAPlan = Effect.provideService(AlchemyContext, {
	dotAlchemy: '.alchemy',
	dev: false,
	adopt: false
});

test('a server without its database says that it cannot look, and Alchemy plans in silence', async () => {
	const [server, plan] = await Promise.all([
		saidWithin2Seconds((shop) => shop),
		saidWithin2Seconds(inAPlan)
	]);
	expect(server).toEqual(
		expect.arrayContaining([
			expect.stringContaining('Nobody could look for records that Customers lacks'),
			expect.stringContaining('Nobody could look for deleted records of Customers')
		])
	);
	expect(plan).toEqual([]);
});

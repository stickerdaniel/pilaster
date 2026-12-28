import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Scope from 'effect/Scope';
import { afterEach, expect, test, vi } from 'vitest';
import { openMarket } from './testing/market.ts';

const between = vi.hoisted(() => ({
	run: undefined as (() => Effect.Effect<unknown, unknown>) | undefined,
	isAtWork: false,
	reads: 0
}));
afterEach(() => void Object.assign(between, { run: undefined, isAtWork: false, reads: 0 }));

vi.mock(import('./standing.ts'), async (original) => {
	const standing = await original();
	const somebodyElse = Effect.suspend(() => {
		if (!between.run || between.isAtWork) return Effect.void;
		between.isAtWork = true;
		between.reads += 1;
		return between
			.run()
			.pipe(Effect.orDie, Effect.ensuring(Effect.sync(() => (between.isAtWork = false))));
	});
	return {
		...standing,
		withStanding:
			(...asked) =>
			(send) =>
				standing.withStanding(...asked)(Effect.andThen(somebodyElse, send)),
		guardsWith: (person) =>
			Layer.effect(
				standing.Standings,
				Effect.gen(function* () {
					const guard = yield* standing.Standings;
					return (effect, call) => guard(Effect.andThen(somebodyElse, effect), call);
				})
			).pipe(Layer.provide(standing.guardsWith(person)))
	};
});

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const opened = Effect.gen(function* () {
	const market = yield* openMarket({ pace: { waits: [0, 0, 0] } });
	yield* market.stock([{ id: 'lamp' }, { id: 'desk' }]);
	const { ada } = market;
	const { commits } = yield* ada.ArchiveProduct({ id: 'lamp' });
	yield* ada.ProductCount({ search: '', filters: {} }, { atLeast: commits });
	const backAndGone = () =>
		Effect.andThen(ada.RestoreProduct({ id: 'lamp' }), ada.ArchiveProduct({ id: 'lamp' }));
	return { ...market, backAndGone };
});
const chosen = { ids: ['lamp'] };

test('a restore that somebody else overtakes writes nothing, and the same command sent again restores once', () =>
	run(
		Effect.gen(function* () {
			const { ada, backAndGone } = yield* opened;
			between.run = backAndGone;
			const command = { commandId: 'once' };
			const first = yield* Effect.exit(ada.RestoreProduct({ id: 'lamp' }, command));
			expect(first._tag).toBe('Failure');
			between.run = undefined;
			const { commits: atLeast } = yield* ada.RestoreProduct({ id: 'lamp' }, command);
			yield* ada.RestoreProduct({ id: 'lamp' }, command);
			const found = yield* ada.ProductDetails({ id: 'lamp' }, { atLeast });
			expect(found?.record).toMatchObject({ archived: false, revision: 5 });
			const titles = ['Restored', 'Archived', 'Restored', 'Archived', 'Created'];
			expect(found?.history.map(({ title }) => title)).toEqual(titles);
		})
	));

test('a run tries a record again that somebody else overtook, and restores it', () =>
	run(
		Effect.gen(function* () {
			const { ada, ended, backAndGone } = yield* opened;
			between.run = () => {
				between.run = undefined;
				return backAndGone();
			};
			yield* ada.RestoreProductOnMany({ id: 'back', chosen } as never);
			expect(yield* ended('back')).toMatchObject({ stands: { how: 'done' }, done: 1, leftOut: [] });
			expect(between.reads).toBe(1);
			const found = yield* ada.ProductDetails({ id: 'lamp' });
			expect(found?.record).toMatchObject({ archived: false, revision: 5 });
		})
	));

test('a run gives up after 4 attempts when somebody else overtakes each of them, and says so', () =>
	run(
		Effect.gen(function* () {
			const { ada, ended, backAndGone } = yield* opened;
			between.run = backAndGone;
			yield* ada.RestoreProductOnMany({ id: 'back', chosen } as never);
			expect(yield* ended('back')).toMatchObject({
				stands: { how: 'done' },
				done: 0,
				leftOut: [{ outcome: 'failed', count: 1, records: [{ id: 'lamp' }] }]
			});
			expect(between.reads).toBe(4);
		})
	));

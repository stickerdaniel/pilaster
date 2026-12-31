import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { WorkflowEngine } from 'effect/workflow';
import { expect, test } from 'vitest';
import { RecordMissing, RecordNotArchived, RecordStore, snapshotOf } from './index.ts';
import { carry, guardsLive, MayBorrow, People, Records, SignedIn } from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const Lamp = Schema.Struct({ id: Schema.String, name: Schema.String });
const kept = { schema: Lamp, right: MayBorrow, deletes: MayBorrow } as const;
const shown = { right: MayBorrow, title: 'name' } as const;

class Before extends Records.Aggregate('Lamp', kept) {}
class Past extends Domain.Model('Room', {
	aggregates: [Before],
	decisions: Before.decisions
}) {}

class Without extends Records.Aggregate('Lamp', { ...kept, restores: false }) {}
class LampsWithout extends Records.Resource('Lamps', { ...shown, from: Without }) {}
const without = Records.all(LampsWithout);
class RoomWithout extends Domain.Model('Room', without) {}
class WithoutApi extends Domain.Api('RoomApi', { model: RoomWithout }) {}

class LampRestored extends Domain.Event('LampRestored', snapshotOf(Lamp)) {}
class RestoreLamp extends Domain.Command('RestoreLamp', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String },
	events: [LampRestored],
	rejects: [RecordMissing, RecordNotArchived]
}) {}
class Own extends Records.Aggregate('Lamp', {
	...kept,
	restores: false,
	commands: [RestoreLamp],
	decide: { RestoreLamp: ({ name }) => ({ archived: false, name: `${name}, again` }) }
}) {}
class LampsOwn extends Records.Resource('Lamps', { ...shown, from: Own }) {}
const own = Records.all(LampsOwn);
class RoomOwn extends Domain.Model('Room', own) {}
class OwnApi extends Domain.Api('RoomApi', { model: RoomOwn }) {}

const page = {
	search: '',
	filters: { archived: [true, false] },
	sort: { by: 'id', descending: false },
	take: 25,
	after: null
} as const;
const by = { id: 'bo', name: 'Bo' };
const atLeast = [
	{ stream: 'Lamp/floor', version: 3 },
	{ stream: 'Lamp/wall', version: 4 }
];

const restoredBefore = Effect.gen(function* () {
	const host = Layer.succeedContext(
		yield* Layer.build(Layer.merge(Domain.InMemory, WorkflowEngine.layerMemory))
	);
	yield* Effect.gen(function* () {
		const context = yield* Layer.build(
			Past.layer(Layer.empty).pipe(Layer.provide(host), Layer.provideMerge(guardsLive))
		);
		const lamps = yield* Effect.provideContext(Before, context);
		for (const id of ['floor', 'wall']) {
			const past = (revision: number, archived: boolean) => ({
				record: { id, name: id, revision, archived },
				by
			});
			yield* lamps.import(
				id,
				[
					new Before.Created(past(1, false)),
					new Before.Archived(past(2, true)),
					new Before.Restored(past(3, false)),
					...(id === 'wall' ? [new Before.Archived(past(4, true))] : [])
				],
				{ commandId: id }
			);
		}
	}).pipe(Effect.scoped);
	return Layer.mergeAll(
		host,
		RecordStore.layerMemory,
		guardsLive,
		Layer.succeed(Records.People, { now: () => Effect.succeed(People.ada) })
	);
});

const eventually = <A, E, R>(ask: Effect.Effect<A, E, R>, isThere: (found: A) => boolean) =>
	ask.pipe(
		Effect.repeat({ until: isThere, schedule: Schedule.spaced('20 millis') }),
		Effect.timeout('5 seconds')
	);

test('a record that somebody restored before stays readable without the generated way back', () =>
	run(
		Effect.gen(function* () {
			const services = yield* restoredBefore;
			const context = yield* Layer.build(
				without.guards.pipe(
					Layer.provideMerge(RoomWithout.layer(without.layer)),
					Layer.provideMerge(services)
				)
			).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
			const client = yield* WithoutApi.clientInProcess.pipe(
				Effect.provide(carry('ada')),
				Effect.provideContext(context)
			);
			expect(Object.keys(client)).not.toContain('RestoreLamp');

			const found = yield* client.LampDetails({ id: 'floor' }, { atLeast });
			expect(found?.record).toMatchObject({ name: 'floor', archived: false });
			expect(found?.history.map(({ title }) => title)).toEqual(['Restored', 'Archived', 'Created']);

			const { entries } = yield* client.LampPage(page, { atLeast });
			expect(entries.map(({ record }) => [record.id, record.archived])).toEqual([
				['floor', false],
				['wall', true]
			]);

			yield* client.DeleteLamp({ id: 'wall' });
			const gone = yield* eventually(
				client.LampDetails({ id: 'wall' }),
				(found) => found?.deletion?.state === 'finished'
			);
			expect(gone).toMatchObject({ removed: true, record: { id: 'wall' } });
		})
	));

test('a project may give its own event the name of the generated one, over records from before', () =>
	run(
		Effect.gen(function* () {
			const services = yield* restoredBefore;
			const context = yield* Layer.build(
				own.guards.pipe(Layer.provideMerge(RoomOwn.layer(own.layer)), Layer.provideMerge(services))
			).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
			const client = yield* OwnApi.clientInProcess.pipe(
				Effect.provide(carry('ada')),
				Effect.provideContext(context)
			);
			const { commits } = yield* client.RestoreLamp({ id: 'wall' });
			const found = yield* client.LampDetails({ id: 'wall' }, { atLeast: commits });
			expect(found?.record).toMatchObject({ name: 'wall, again', archived: false });
			expect(found?.history.map(({ title }) => title)).toEqual([
				'Restored',
				'Archived',
				'Restored',
				'Archived',
				'Created'
			]);
		})
	));

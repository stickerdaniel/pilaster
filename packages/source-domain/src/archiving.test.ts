import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as References from 'effect/References';
import * as Schedule from 'effect/Schedule';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import { WorkflowEngine } from 'effect/workflow';
import { expect, expectTypeOf, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { RecordArchived, RecordMissing, RecordStore, snapshotOf } from './index.ts';
import { rowOf } from './testing/files.ts';
import { receiptsOf } from './testing/receipts.ts';
import {
	carry,
	guardsLive,
	MayBorrow,
	MaySeeShelves,
	type PersonId,
	People,
	Records,
	SignedIn
} from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const Machine = Schema.Struct({ id: Schema.String, name: Schema.String, runs: Schema.Boolean });
class MachineRetired extends Domain.Event('MachineRetired', snapshotOf(Machine)) {}
class StillRunning extends Domain.Rejection('StillRunning') {}
class RetireMachine extends Domain.Command('RetireMachine', {
	middleware: [SignedIn, MaySeeShelves],
	input: { id: Schema.String },
	events: [MachineRetired],
	rejects: [RecordMissing, RecordArchived, StillRunning]
}) {}
class MachineRecord extends Records.Aggregate('Machine', {
	schema: Machine,
	right: MayBorrow,
	archives: false,
	deletes: MayBorrow,
	commands: [RetireMachine],
	decide: {
		RetireMachine: ({ runs }) => (runs ? new StillRunning() : { archived: true })
	}
}) {}
const Retire = Admin.Action('Retire', {
	command: RetireMachine,
	right: MaySeeShelves,
	on: MachineRecord.schema,
	many: true,
	title: 'Retire',
	given: { id: 'id' },
	archives: true,
	refusals: { StillRunning: { text: () => 'It still runs.' } }
});
class Machines extends Records.Resource('Machines', {
	from: MachineRecord,
	right: MayBorrow,
	title: 'name',
	actions: [Retire],
	onMany: ['Restore', 'Delete'],
	imports: MayBorrow
}) {}

const Part = Schema.Struct({ id: Schema.String, name: Schema.String });
class PartArchived extends Domain.Event('PartPutAway', snapshotOf(Part)) {}
class ArchivePart extends Domain.Command('ArchivePart', {
	middleware: [SignedIn, MayBorrow],
	input: { id: Schema.String },
	events: [PartArchived],
	rejects: [RecordMissing, RecordArchived]
}) {}
class PartRecord extends Records.Aggregate('Part', {
	schema: Part,
	right: MayBorrow,
	archives: false,
	commands: [ArchivePart],
	decide: { ArchivePart: () => ({ archived: true }) }
}) {}
class Parts extends Records.Resource('Parts', {
	from: PartRecord,
	right: MayBorrow,
	title: 'name'
}) {}

const resources = Records.all(Machines, Parts);
class Plant extends Domain.Model('Plant', resources) {}
class PlantApi extends Domain.Api('PlantApi', { model: Plant }) {}

const openPlant = Effect.gen(function* () {
	const context = yield* Layer.build(
		resources.guards.pipe(
			Layer.provideMerge(Plant.layer(resources.layer)),
			Layer.provide([Domain.InMemory, WorkflowEngine.layerMemory]),
			Layer.provideMerge(RecordStore.layerMemory),
			Layer.provideMerge(guardsLive),
			Layer.provide(Layer.succeed(Records.People, { now: () => Effect.succeed(People.ada) }))
		)
	).pipe(Effect.provideService(References.MinimumLogLevel, 'Warn'));
	const as = (person: PersonId) =>
		PlantApi.clientInProcess.pipe(Effect.provide(carry(person)), Effect.provideContext(context));
	const client = yield* as('ada');
	const ended = (id: string) =>
		client.PilasterRunAnswer({ id }).pipe(
			Effect.repeat({
				until: ({ stands }) => stands._tag === 'Ended',
				schedule: Schedule.spaced('20 millis')
			}),
			Effect.timeout('20 seconds')
		);
	return { client, as, context, ended };
});

const active = { search: '', filters: { archived: [false] } } as const;
const archived = { search: '', filters: { archived: [true] } } as const;
const press = { id: 'press', name: 'Press', runs: false };
const lathe = { id: 'lathe', name: 'Lathe', runs: true };

test('an own action is the only way to archive, and its rule and its right hold', () =>
	run(
		Effect.gen(function* () {
			const { client, as } = yield* openPlant;
			expectTypeOf(client).not.toHaveProperty('ArchiveMachine');
			expectTypeOf(MachineRecord).not.toHaveProperty('Archive');
			expect(Object.keys(client).filter((name) => name.startsWith('Archive'))).toEqual([
				'ArchivePart'
			]);
			const pia = yield* as('pia');
			const made = receiptsOf(
				yield* Effect.all([pia.CreateMachine(press), pia.CreateMachine(lathe)])
			);
			const offered = Effect.map(
				pia.MachineDetails({ id: 'press' }, { atLeast: made }),
				(found) => found?.available
			);
			expect(yield* offered).toMatchObject({ Retire: { _tag: 'Absent' } });
			expect(yield* Effect.flip(pia.RetireMachine({ id: 'press' }))).toMatchObject({
				_tag: 'NotAllowed'
			});
			expect(yield* Effect.flip(client.RetireMachine({ id: 'lathe' }))).toMatchObject({
				_tag: 'StillRunning'
			});
			const { commits } = yield* client.RetireMachine({ id: 'press' });
			const found = yield* client.MachineDetails({ id: 'press' }, { atLeast: commits });
			expect(found?.record).toMatchObject({
				archived: true,
				archivedBy: 'Ada',
				archivedAt: expect.any(Number)
			});
			expect(found?.available).toMatchObject({
				Retire: { _tag: 'Absent' },
				Edit: { _tag: 'Absent' },
				Restore: { _tag: 'Open' },
				Delete: { _tag: 'Open' }
			});
			const atLeast = [...made, ...commits];
			expect(yield* client.MachineCount(active, { atLeast })).toBe(1);
			expect(yield* client.MachineCount(archived, { atLeast })).toBe(1);
		})
	));

test('a record from before stays readable, comes back and can be deleted for good', () =>
	run(
		Effect.gen(function* () {
			const { client, context } = yield* openPlant;
			const machines = yield* Effect.provideContext(Machines.from, context);
			const by = { id: 'bo', name: 'Bo' };
			for (const id of ['old', 'older']) {
				const record = { id, name: id, runs: true, revision: 1 };
				const { stream, version } = yield* machines.import(
					id,
					[
						new Machines.from.Created({ record: { ...record, archived: false }, by }),
						new Machines.from.Archived({ record: { ...record, revision: 2, archived: true }, by })
					],
					{ commandId: id }
				);
				const found = yield* client.MachineDetails({ id }, { atLeast: [{ stream, version }] });
				expect(found?.record).toMatchObject({ archived: true, archivedBy: 'Bo' });
				expect(found?.history.map(({ title }) => title)).toEqual(['Archived', 'Created']);
			}
			const { commits } = yield* client.RestoreMachine({ id: 'old' });
			const back = yield* client.MachineDetails({ id: 'old' }, { atLeast: commits });
			expect(back?.record).toMatchObject({ archived: false, runs: true });
			expect(yield* Effect.flip(client.DeleteMachine({ id: 'old' }))).toMatchObject({
				_tag: 'RecordNotArchived'
			});
			const { commits: gone } = yield* client.DeleteMachine({ id: 'older' });
			const deleted = yield* client.MachineDetails({ id: 'older' }, { atLeast: gone });
			expect(deleted).toMatchObject({ removed: true, record: { id: 'older' } });
		})
	));

test('a run and the way back from an import take the own action, and name what its rule refuses', () =>
	run(
		Effect.gen(function* () {
			const { client, ended } = yield* openPlant;
			expect(Object.keys(client)).not.toContain('ArchiveMachineOnMany');
			yield* client.CreateMachine(press);
			yield* client.MachineImport({
				id: 'import-spring',
				file: 'machines.csv',
				columns: ['Name', 'Runs'],
				rows: 2,
				parts: 1,
				existing: 'leaveOut'
			});
			const rows = [rowOf(1, { name: 'Saw', runs: false }), rowOf(2, { name: 'Fan', runs: true })];
			yield* client.PilasterImportRows({ id: 'import-spring', part: 0, rows });
			expect(yield* ended('import-spring')).toMatchObject({ made: 2 });
			yield* client.RetireMachineOnMany({ id: 'back', chosen: { run: 'import-spring' } });
			const answer = yield* ended('back');
			expect(answer).toMatchObject({ action: 'Retire', done: 1 });
			expect(answer.leftOut.map(({ text, records }) => [records[0]?.title, text])).toEqual([
				['Fan', 'It still runs.']
			]);
			const stands = yield* Effect.forEach(['press', 'f1-1', 'f1-2'], (id) =>
				Effect.map(client.MachineDetails({ id }), (found) => found?.record.archived)
			);
			expect(stands).toEqual([false, true, false]);
		})
	));

test('a project may give its own command the free name, and no run archives by itself', () =>
	run(
		Effect.gen(function* () {
			const { client } = yield* openPlant;
			yield* client.CreatePart({ id: 'bolt', name: 'Bolt' });
			const { commits } = yield* client.ArchivePart({ id: 'bolt' });
			const found = yield* client.PartDetails({ id: 'bolt' }, { atLeast: commits });
			expect(found?.record).toMatchObject({ archived: true, archivedBy: 'Ada' });
			Records.Resource('Again', {
				from: PartRecord,
				right: MayBorrow,
				title: 'name',
				// @ts-expect-error The aggregate has no Archive to run on many
				onMany: ['Archive']
			});
		})
	));

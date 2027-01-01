import * as Domain from '@alchemy.run/domain';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { FieldClosed, RecordMissing, RecordStore, ReferenceRefused, snapshotOf } from './index.ts';
import { LODGINGS, openLodge, StayRecord, type LodgeClient } from './testing/lodge.ts';
import { writingTo } from './testing/log.ts';
import { startPostgres } from './testing/postgres.ts';
import { carry, guardsLive, MayBorrow, Records, SignedIn } from './testing/workshop.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));
const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
};

const furnished = Effect.fn(function* (kind: keyof typeof STORES = 'memory') {
	const lodge = yield* openLodge(yield* STORES[kind]);
	const rooms = yield* Effect.forEach(['attic', 'blue', 'cellar'], (id) =>
		lodge.ada.CreateRoom({ id, floor: 1 })
	);
	const atLeast = rooms.flatMap(({ commits }) => commits);
	yield* lodge.ada.RoomCount({ search: '', filters: {} }, { atLeast });
	return lodge;
});
const offered = (
	client: LodgeClient,
	field: string,
	follows?: Readonly<Record<string, string | number>>
) =>
	Effect.map(
		client.StayChoices({ field, search: '', ...(follows && { follows }) }),
		({ entries }) => entries.map(({ id }) => id)
	);
const stay = (id: string, roomId: string | null, others: object = {}) => ({
	id,
	guest: id,
	nights: 1,
	secret: false,
	roomId,
	nextId: null,
	...others
});
const saved = (client: LodgeClient, sent: ReturnType<typeof stay>) =>
	Effect.flatMap(client.CreateStay(sent), ({ commits: atLeast }) =>
		client.StayCount({ search: '', filters: {} }, { atLeast })
	);
const unfit = (field: string, id: string, follows = ['nights']) => ({
	_tag: 'ReferenceRefused',
	chosen: [{ field, id, unfit: { follows, sent: true } }]
});

test.each(['memory', 'Postgres'] as const)(
	'in %s a form offers the rooms that no stay has yet, and a filter offers every room',
	(kind) =>
		run(
			Effect.gen(function* () {
				const { ada } = yield* furnished(kind);
				for (const [id, free] of [
					['attic', ['blue', 'cellar']],
					['blue', ['cellar']]
				] as const) {
					const { commits: atLeast } = yield* ada.CreateStay(stay(id, id));
					const asked = { field: 'roomId', search: '', follows: { nights: 1 } };
					const { entries } = yield* ada.StayChoices(asked, { atLeast });
					expect(entries.map((room) => room.id)).toEqual(free);
				}
				expect(yield* offered(ada, 'roomId')).toEqual(['attic', 'blue', 'cellar']);
				expect(yield* offered(ada, 'roomId', { nights: 1, id: 'blue' })).toEqual([
					'blue',
					'cellar'
				]);
			})
		)
);

test('a save past the form is refused at the field when another booking has the room', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* furnished();
			yield* saved(ada, stay('one', 'attic'));
			expect(yield* Effect.flip(ada.CreateStay(stay('two', 'attic')))).toMatchObject(
				unfit('roomId', 'attic')
			);
			yield* saved(ada, stay('two', 'blue'));
			expect(
				yield* Effect.flip(ada.UpdateStay({ id: 'two', revision: 1, changes: { roomId: 'attic' } }))
			).toMatchObject(unfit('roomId', 'attic'));
		})
	));

test('a stay that keeps its room is saved, although it has the room itself', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* furnished();
			yield* saved(ada, stay('one', 'attic'));
			const longer = { id: 'one', revision: 1, changes: { nights: 3, roomId: 'attic' } };
			expect(yield* ada.UpdateStay(longer)).toMatchObject({ reply: { record: { revision: 2 } } });
		})
	));

test('a stay moves to a free room, and its unused field counts as it will be saved', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* furnished();
			yield* saved(ada, stay('one', 'attic'));
			const move = { id: 'one', revision: 1, changes: { roomId: 'blue' } };
			expect(yield* ada.UpdateStay(move)).toMatchObject({ reply: { record: { revision: 2 } } });
			const shorter = { id: 'one', revision: 2, changes: { day: true, roomId: 'blue' } };
			expect(yield* ada.UpdateStay(shorter)).toMatchObject({ reply: { record: { revision: 3 } } });
			const visit = Struct.omit(stay('two', 'cellar', { day: true }), ['nights']);
			expect(yield* ada.CreateStay(visit)).toMatchObject({ reply: { record: { id: 'two' } } });
		})
	));

test('a room whose only stay is hidden from the person is offered, and the save is taken', () =>
	run(
		Effect.gen(function* () {
			const { ada, bo } = yield* furnished();
			yield* saved(ada, stay('one', 'attic', { secret: true }));
			expect(yield* offered(ada, 'roomId', { nights: 1 })).toEqual(['blue', 'cellar']);
			expect(yield* offered(bo, 'roomId', { nights: 1 })).toEqual(['attic', 'blue', 'cellar']);
			yield* bo.CreateStay(stay('two', 'attic'));
		})
	));

test('a person without the right to the stays is offered nothing, and the save is refused alike', () =>
	run(
		Effect.gen(function* () {
			const { ada, pia } = yield* furnished();
			yield* saved(ada, stay('one', 'attic'));
			expect(yield* offered(pia, 'roomId', { nights: 1 })).toEqual([]);
			for (const roomId of ['attic', 'blue'])
				expect(yield* Effect.flip(pia.CreateStay(stay('two', roomId)))).toMatchObject(
					unfit('roomId', roomId)
				);
			yield* pia.CreateStay(stay('two', null));
		})
	));

test('a condition over another table reads the followed value, and an archived record does not count', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* furnished();
			const [, slow] = [
				yield* ada.CreateRepair({ id: 'leak', roomId: 'attic', urgent: true }),
				yield* ada.CreateRepair({ id: 'paint', roomId: 'blue', urgent: false })
			];
			yield* ada.StayChoices({ field: 'nextId', search: '' }, { atLeast: slow.commits });
			expect(yield* offered(ada, 'nextId', { nights: 1 })).toEqual(['blue', 'cellar']);
			expect(yield* offered(ada, 'nextId', { nights: 2 })).toEqual(['cellar']);
			const { commits: atLeast } = yield* ada.CreateStay(stay('one', null, { nextId: 'blue' }));
			const longer = { id: 'one', revision: 1, changes: { nights: 2, nextId: 'blue' } };
			expect(yield* Effect.flip(ada.UpdateStay(longer))).toMatchObject(unfit('nextId', 'blue'));
			const gone = yield* ada.ArchiveRepair({ id: 'paint' });
			yield* ada.StayChoices(
				{ field: 'nextId', search: '' },
				{ atLeast: [...atLeast, ...gone.commits] }
			);
			yield* ada.UpdateStay(longer);
		})
	));

test('an own command that sets such a field stops the start and says what to do', () => {
	const Bed = Schema.Struct({
		id: Schema.String,
		nights: Schema.Int,
		stayId: Schema.String.pipe(Admin.refersTo(() => StayRecord.schema))
	});
	const declare = (taken: Schema.Struct.Fields) => () => {
		class Moved extends Domain.Event('BedMoved', snapshotOf(Bed)) {}
		class Move extends Domain.Command('MoveBed', {
			middleware: [SignedIn, MayBorrow],
			input: { id: Schema.String, ...taken },
			events: [Moved],
			rejects: [RecordMissing, FieldClosed, ReferenceRefused]
		}) {}
		return Records.Aggregate('Bed', {
			schema: Bed,
			right: MayBorrow,
			offers: {
				stayId: {
					follows: ['nights'],
					has: { taken: { through: 'stayId' } },
					where: () => ({ taken: false })
				}
			},
			commands: [Move as never],
			decide: { MoveBed: () => ({}) }
		} as never);
	};
	expect(declare({})).not.toThrow();
	for (const field of ['stayId', 'nights'] as const)
		expect(declare({ [field]: Bed.fields[field] })).toThrow(
			`offers of Bed has stayId with has, and MoveBed sets ${field}. The server weighs has in Create and Update alone, so leave one of the two out`
		);
});

test('an own command that changes a followed field fails with the way out in the log', () => {
	const lines: string[] = [];
	const Bunk = Schema.Struct({
		id: Schema.String,
		nights: Schema.Int,
		stayId: Schema.String.pipe(Admin.refersTo(() => StayRecord.schema))
	});
	class Extended extends Domain.Event('BunkExtended', snapshotOf(Bunk)) {}
	const lengthens = {
		middleware: [SignedIn, MayBorrow],
		input: { id: Schema.String },
		events: [Extended]
	} as const;
	class Extend extends Domain.Command('ExtendBunk', { ...lengthens, rejects: [RecordMissing] }) {}
	class Prolong extends Domain.Command('ProlongBunk', {
		...lengthens,
		rejects: [RecordMissing, ReferenceRefused]
	}) {}
	const longer = ({ nights }: typeof Bunk.Type) => ({ nights: nights + 1 });
	class BunkRecord extends Records.Aggregate('Bunk', {
		schema: Bunk,
		right: MayBorrow,
		offers: {
			stayId: {
				follows: ['nights'],
				has: { taken: { through: 'stayId' } },
				where: () => ({ taken: false })
			}
		},
		commands: [Extend, Prolong],
		decide: { ExtendBunk: longer, ProlongBunk: longer }
	}) {}
	const right = MayBorrow;
	class Bunks extends Records.Resource('Bunks', { from: BunkRecord, right, title: 'id' }) {}
	const resources = Records.all(...LODGINGS, Bunks);
	class Dorm extends Domain.Model('Dorm', resources) {}
	class DormApi extends Domain.Api('DormApi', { model: Dorm }) {}
	const model = resources.guards.pipe(
		Layer.provideMerge(Dorm.layer(resources.layer)),
		Layer.provide(Domain.InMemory),
		Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guardsLive))
	);
	return run(
		Effect.gen(function* () {
			const ada = yield* DormApi.clientInProcess.pipe(Effect.provide(carry('ada')));
			yield* ada.CreateStay(stay('one', null));
			yield* ada.CreateBunk({ id: 'low', nights: 1, stayId: 'one' });
			for (const command of ['ExtendBunk', 'ProlongBunk'] as const) {
				lines.length = 0;
				expect(Exit.isFailure(yield* Effect.exit(ada[command]({ id: 'low' })))).toBe(true);
				expect(lines.join('\n')).toContain(
					`${command} changes nights, and stayId follows it in offers of Bunk with has. The server weighs has in Create and Update alone, so change the field in Update alone, or leave has out`
				);
			}
		}).pipe(Effect.provide(model), Effect.provide(Logger.layer([writingTo(lines)])))
	);
});

test('one Add that links two stays with one room is refused at the room, and it saves nothing', () =>
	run(
		Effect.gen(function* () {
			const { ada } = yield* furnished();
			yield* saved(ada, stay('one', null));
			yield* saved(ada, stay('two', null));
			const list = {
				search: '',
				filters: {},
				sort: { by: 'id', descending: false },
				take: 25,
				after: null
			} as const;
			const refused = { ...unfit('room', 'attic', []) };
			const both = { stay: ['one', 'two'], room: ['attic'] };
			expect(yield* Effect.flip(ada.AddKey({ ...both, copies: 1 }))).toMatchObject(refused);
			expect((yield* ada.KeyPage(list)).entries).toEqual([]);
			yield* ada.AddKey({ stay: ['one'], room: ['blue', 'cellar'], copies: 1 });
			const { commits } = yield* ada.AddKey({ ...both, copies: 0 });
			expect((yield* ada.KeyPage(list, { atLeast: commits })).entries).toHaveLength(4);
			expect(
				yield* Effect.flip(ada.AddKey({ stay: ['two'], room: ['blue'], copies: 1 }))
			).toMatchObject(unfit('room', 'blue', []));
			yield* ada.UpdateKey({ id: 'one:blue', revision: 1, changes: { copies: 2 } });
		})
	));

test('a condition that asks the wrong field stops the start and says what to do', () => {
	const Shed = Schema.Struct({
		id: Schema.String,
		stayId: Schema.NullOr(Schema.String.pipe(Admin.refersTo(() => StayRecord.schema))),
		size: Schema.Int
	});
	const right = MayBorrow;
	const Door = Schema.Struct({ id: Schema.String, stayId: Shed.fields.stayId });
	class DoorRecord extends Records.Aggregate('Door', {
		schema: Door,
		right
	}) {}
	const shed = { schema: Shed, right };
	const declared = (has: object) =>
		Records.Aggregate('Shed', {
			...shed,
			offers: { stayId: { has: has as never, where: () => ({}) } }
		});
	const start = (ShedRecord: ReturnType<typeof declared>) => () => {
		const Sheds = Records.Resource('Sheds', { from: ShedRecord, right, title: 'id' });
		const Stays = Records.Resource('Stays', { from: StayRecord, right, title: 'guest' });
		Admin.Panel('Yard', {
			serves: Domain.Api('YardApi', { model: Domain.Model('Yard', Records.all(Sheds, Stays)) }),
			resources: [Sheds, Stays]
		} as never);
	};
	const typed = Records.Aggregate('Shed', {
		...shed,
		// @ts-expect-error The field size refers to nothing
		offers: { stayId: { has: { taken: { through: 'size' } }, where: () => ({ taken: false }) } }
	});
	expect(start(typed)).toThrow('The field size of Shed is no reference to the schema of Stay');
	Records.Aggregate('Shed', {
		...shed,
		// @ts-expect-error No condition is called free
		offers: { stayId: { has: { taken: { through: 'stayId' } }, where: () => ({ free: true }) } }
	});
	expect(start(declared({ taken: { through: 'stayId' } }))).not.toThrow();
	const refusals = [
		[
			{ nights: { through: 'stayId' } },
			'stayId in offers of Shed has a condition named nights, as a field of Stay. Give it another name'
		],
		[
			{ taken: { of: () => DoorRecord, through: 'stayId' } },
			'The condition taken of stayId in offers of Shed asks Door, and no resource of the panel shows it, so nobody would have the right to it. Make a resource for it with Records.Resource'
		],
		[
			{ taken: { through: 'stayId', by: 'id' } },
			'The condition taken of stayId in offers of Shed has no option by. It takes of, through, where'
		]
	] as const;
	for (const [has, refusal] of refusals) expect(start(declared(has))).toThrow(refusal);
});

test('a server without resources.guards stops at the start and says what to do', () => {
	const Hut = Schema.Struct({ id: Schema.String });
	class HutRecord extends Records.Aggregate('Hut', {
		schema: Hut,
		right: MayBorrow,
		archives: false,
		restores: false
	}) {}
	const Party = Schema.Struct({
		id: Schema.String,
		hutId: Schema.String.pipe(Admin.refersTo(() => HutRecord.schema))
	});
	class PartyRecord extends Records.Aggregate('Party', {
		schema: Party,
		right: MayBorrow,
		archives: false,
		restores: false,
		offers: { hutId: { has: { taken: { through: 'hutId' } }, where: () => ({ taken: false }) } }
	}) {}
	const right = MayBorrow;
	class Huts extends Records.Resource('Huts', { from: HutRecord, right, title: 'id' }) {}
	class Parties extends Records.Resource('Parties', { from: PartyRecord, right, title: 'id' }) {}
	const resources = Records.all(Huts, Parties);
	class Camp extends Domain.Model('Camp', resources) {}
	class CampApi extends Domain.Api('CampApi', { model: Camp }) {}
	const model = Camp.layer(resources.layer).pipe(
		Layer.provide(Domain.InMemory),
		Layer.provideMerge(Layer.merge(RecordStore.layerMemory, guardsLive))
	);
	const start = (server: Layer.Layer<never>) =>
		Effect.runPromise(Effect.scoped(Layer.build(server)));
	const served = Layer.effectDiscard(CampApi);
	return Promise.all([
		start(served.pipe(Layer.provide(resources.guards), Layer.provide(model))),
		expect(start(served.pipe(Layer.provide(model)) as never)).rejects.toThrow(
			'The server has no resources.guards, and its commands read other records before they save. Provide resources.guards beside the layer of the model'
		)
	]);
});

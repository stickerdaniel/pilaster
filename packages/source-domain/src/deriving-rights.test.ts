import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { describe, expect, test } from 'vitest';
import { planned, refusal, unfit, type Client, type Planning } from './testing/planning.ts';

const machine = {
	drive: 'fuel',
	insured: false,
	longest: 240,
	hourly: 10,
	area: 'north',
	secret: false
} as const;
const HIDDEN = 'hush';
const MISSING = 'none';

const plan = <A, E>(scenario: (planning: Planning) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(
		planned((planning) =>
			Effect.gen(function* () {
				const { ada } = planning;
				yield* ada.CreateShop({ id: 'north', name: 'North' });
				yield* ada.CreateMachine({ ...machine, id: 'road', name: 'Road' });
				yield* ada.CreateMachine({ ...machine, id: 'city', name: 'City', drive: 'electric' });
				yield* ada.CreateMachine({ ...machine, id: 'twin', name: 'Twin', drive: 'electric' });
				yield* ada.CreateMachine({ ...machine, id: 'far', name: 'Far', area: 'south' });
				yield* ada.CreateMachine({ ...machine, id: HIDDEN, name: 'Hush', secret: true });
				const long = { ...machine, id: 'long', name: 'Long', longest: 300 };
				const { commits: atLeast } = yield* ada.CreateMachine(long);
				yield* ada.MachineCount({ search: '', filters: {} }, { atLeast });
				return yield* scenario(planning);
			})
		)
	);

const make = (client: Client, sent: object = {}) =>
	client.CreateRepair({ id: 'one', name: 'One', machineId: 'road', ...sent });
const change = (client: Client, changes: object, revision = 1) =>
	client.UpdateRepair({ id: 'one', revision, changes });

describe('a hidden machine and a missing one are refused alike', () => {
	const bothOf = <A, E>(ask: (machineId: string) => Effect.Effect<A, E>) =>
		Effect.gen(function* () {
			const hidden = yield* refusal(ask(HIDDEN));
			expect(JSON.parse(JSON.stringify(hidden).replaceAll(HIDDEN, MISSING))).toEqual(
				yield* refusal(ask(MISSING))
			);
			return hidden;
		});

	test('while the copied area decides who sees the repair, on a create, a change and an "Add"', () =>
		plan(({ ada, as }) =>
			Effect.gen(function* () {
				const nora = yield* as('nora', 'secrets', 'south');
				yield* make(ada);
				const unseen = { _tag: 'RecordOutOfSight', fields: ['machineId'] };
				const created = yield* bothOf((machineId) => make(nora, { id: 'two', machineId }));
				expect(created).toEqual(unseen);
				expect(yield* bothOf((machineId) => change(nora, { machineId }))).toEqual(unseen);
				const added = yield* bothOf((id) => nora.AddLoan({ machine: [id], shop: ['north'] }));
				expect(added).toEqual({ ...unseen, fields: ['machine'] });
			})
		));

	test('when the copy has no empty value', () =>
		plan(({ ada, as }) =>
			Effect.gen(function* () {
				const nora = yield* as('nora', 'secrets');
				yield* ada.CreateRental({ id: 'one', name: 'One', machineId: 'road' });
				const unseen = {
					_tag: 'ReferenceRefused',
					chosen: [{ field: 'machineId', id: HIDDEN }]
				};
				const created = yield* bothOf((machineId) =>
					nora.CreateRental({ id: 'two', name: 'Two', machineId })
				);
				expect(created).toEqual(unseen);
				const changed = yield* bothOf((machineId) =>
					nora.UpdateRental({ id: 'one', revision: 1, changes: { machineId } })
				);
				expect(changed).toEqual(unseen);
			})
		));
});

test('a repair whose area is out of sight is refused at the machine, on a create too', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const nora = yield* as('nora', 'south');
			const unseen = { _tag: 'RecordOutOfSight', fields: ['machineId'] };
			expect(yield* refusal(make(nora, { machineId: 'far' }))).toEqual(unseen);
			yield* make(ada);
			expect(yield* refusal(change(nora, { machineId: 'far' }))).toEqual(unseen);
		})
	));

test('a machine whose drive would empty a closed battery is refused at the machine', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const clerk = yield* as('cleo', 'write battery');
			yield* make(ada, { machineId: 'city', battery: 'half' });
			expect(yield* refusal(change(clerk, { machineId: 'road' }))).toEqual(
				unfit([['machineId'], 'This would empty Battery, and you may not change it.'])
			);
		})
	));

test('a closed battery that is sent unchanged beside another machine is accepted', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const clerk = yield* as('cleo', 'write battery');
			yield* make(ada, { machineId: 'city', battery: 'half' });
			const { commits: atLeast } = yield* change(clerk, { machineId: 'twin', battery: 'half' });
			expect((yield* ada.RepairDetails({ id: 'one' }, { atLeast }))?.record).toMatchObject({
				machineId: 'twin',
				battery: 'half'
			});
		})
	));

test('a person from whom the drive is hidden reads it nowhere, and no answer names it', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const dora = yield* as('dora', 'see drive');
			yield* make(ada, { machineId: 'city', battery: 'half' });
			yield* change(ada, { machineId: 'road' });
			const renamed = yield* dora.UpdateMachine({
				id: 'road',
				revision: 1,
				changes: { insured: true }
			});
			const { reply, commits } = yield* change(dora, { machineId: 'far' }, 2);
			expect(reply.changed).toEqual(['machineId']);
			const atLeast = [...renamed.commits, ...commits];
			const found = yield* dora.RepairDetails({ id: 'one' }, { atLeast });
			const hidden = ['drive', 'battery', 'insured', 'longest', 'area'];
			expect(hidden.filter((field) => field in (found?.record ?? {}))).toEqual([]);
			const named = found?.history.flatMap(({ changes }) => changes.map(({ field }) => field));
			expect(new Set(named)).toEqual(new Set(['machineId']));
			expect(yield* refusal(change(dora, { machineId: 'long' }, 3))).toEqual(
				unfit([['machineId'], null])
			);
			yield* dora.RepairCount({ search: '', filters: {} }, { atLeast });
			const rows = yield* dora.PilasterImportCheck({
				of: 'Repairs',
				rows: ['One', 'Two'].map((name, at) => ({
					line: at + 2,
					id: null,
					own: `row-${at + 2}`,
					values: { name, machineId: 'road' },
					names: {},
					unread: []
				}))
			});
			for (const { followed, reason } of rows) {
				expect(reason).toBeNull();
				expect(hidden.filter((field) => field in followed)).toEqual([]);
			}
		})
	));

test('a person from whom the machine is hidden reads no drive', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const mona = yield* as('mona', 'see machine');
			yield* make(ada);
			const { commits: atLeast } = yield* change(ada, { machineId: 'city', battery: 'half' });
			const found = yield* mona.RepairDetails({ id: 'one' }, { atLeast });
			for (const field of ['machineId', 'drive', 'battery', 'insured', 'longest', 'area'])
				expect(found?.record).not.toHaveProperty(field);
			expect(found?.record).toMatchObject({ name: 'One' });
			expect(found?.history[0]?.changes).toEqual([]);
		})
	));

test('a person who may write and not open a repair reads in changed what they sent', () =>
	plan(({ ada, as }) =>
		Effect.gen(function* () {
			const pia = yield* as('pia', 'MayOpenRepairs');
			yield* make(ada, { machineId: 'city', battery: 'half' });
			const { reply } = yield* change(pia, { machineId: 'road' });
			expect(reply.changed).toEqual(['machineId']);
		})
	));

describe('the answer to a chosen machine tells the form what it brings', () => {
	const broughtBy = Effect.fn(function* (client: Client, asked: object) {
		const { entries } = yield* client.RepairChoices({
			field: 'machineId',
			search: '',
			follows: { shop: '' },
			...asked
		});
		return Object.fromEntries(entries.map(({ id, brings }) => [id, brings]));
	});

	test('for that machine alone, without a value that the repair does not take', () =>
		plan(({ ada }) =>
			Effect.gen(function* () {
				const { commits: atLeast } = yield* make(ada);
				yield* ada.RepairDetails({ id: 'one' }, { atLeast });
				const north = { insured: false, area: 'north' };
				expect(yield* broughtBy(ada, { chosen: 'city' })).toEqual({
					city: { ...north, drive: 'electric', longest: 240 }
				});
				expect(yield* broughtBy(ada, { chosen: 'long' })).toEqual({
					long: { ...north, drive: 'fuel' }
				});
				expect(yield* broughtBy(ada, { field: 'lentId', follows: {}, chosen: 'city' })).toEqual({
					city: { lentDrive: 'electric' }
				});
				expect(new Set(Object.values(yield* broughtBy(ada, {})))).toEqual(new Set([undefined]));
			})
		));

	test('and nobody who may only read repairs, or never change their machine', () =>
		plan(({ ada, as }) =>
			Effect.gen(function* () {
				const rita = yield* as('rita', 'MayPlan');
				const cleo = yield* as('cleo', 'write machine');
				const { commits: atLeast } = yield* make(ada);
				yield* ada.RepairDetails({ id: 'one' }, { atLeast });
				for (const reader of [rita, cleo]) {
					expect(yield* broughtBy(reader, { chosen: 'city' })).toEqual({ city: undefined });
					const { record } = (yield* reader.RepairDetails({ id: 'one' })) ?? {};
					expect(record).toMatchObject({ machineId: 'road', drive: 'fuel' });
				}
			})
		));

	test('and never a hidden machine or a copy that the person may not read', () =>
		plan(({ ada, as }) =>
			Effect.gen(function* () {
				const nora = yield* as('nora', 'secrets');
				const dora = yield* as('dora', 'see drive');
				const { commits: atLeast } = yield* make(ada);
				yield* ada.RepairDetails({ id: 'one' }, { atLeast });
				expect(yield* broughtBy(nora, { chosen: HIDDEN })).toEqual({});
				expect(yield* broughtBy(dora, { chosen: 'city' })).toEqual({ city: undefined });
			})
		));
});

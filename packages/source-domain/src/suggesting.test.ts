import { toToolkit } from '@alchemy.run/domain/Ai';
import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { PlanningApi } from './testing/events.ts';
import { planned, type Client, type Planning } from './testing/planning.ts';

const machine = {
	drive: 'electric',
	insured: false,
	longest: 240,
	hourly: 10,
	area: 'north',
	secret: false
} as const;

const plan = <A, E>(scenario: (planning: Planning) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(
		planned((planning) =>
			Effect.gen(function* () {
				const { ada } = planning;
				for (const own of [
					{ id: 'city', name: 'City' },
					{ id: 'long', name: 'Long', longest: 300 },
					{ id: 'hush', name: 'Hush', secret: true }
				]) {
					const { commits: atLeast } = yield* ada.CreateMachine({ ...machine, ...own });
					yield* ada.MachineDetails({ id: own.id }, { atLeast });
				}
				return yield* scenario(planning);
			})
		)
	);

const broughtBy = Effect.fn(function* (client: Client, chosen?: string) {
	const { entries } = yield* client.HireChoices({
		field: 'machineId',
		search: '',
		...(chosen !== undefined && { chosen })
	});
	return Object.fromEntries(entries.map(({ id, brings }) => [id, brings]));
});

test('the choices bring the values that a path names, for the chosen record alone, and no other', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			expect(yield* broughtBy(ada, 'city')).toEqual({ city: { drive: 'electric', longest: 240 } });
			const all = yield* broughtBy(ada);
			expect(Object.keys(all).toSorted()).toEqual(['city', 'hush', 'long']);
			expect(new Set(Object.values(all))).toEqual(new Set([undefined]));
		})
	));

test('a machine brings nothing to a person who may not rent or may not choose one', () =>
	plan(({ as }) =>
		Effect.gen(function* () {
			for (const lacks of ['MayPlan', 'write machine']) {
				const reader = yield* as(lacks, lacks);
				expect(yield* broughtBy(reader, 'city')).toEqual({ city: undefined });
			}
		})
	));

test('a machine that this person may not see brings nothing, and no value comes for a closed field', () =>
	plan(({ as }) =>
		Effect.gen(function* () {
			const nora = yield* as('nora', 'secrets');
			const dora = yield* as('dora', 'see drive');
			expect(yield* broughtBy(nora, 'hush')).toEqual({});
			expect(yield* broughtBy(dora, 'city')).toEqual({ city: { longest: 240 } });
			const cleo = yield* as('cleo', 'write drive');
			expect(yield* broughtBy(cleo, 'city')).toEqual({ city: { longest: 240 } });
		})
	));

test('a time that the field does not take is left out, and the other values arrive', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			expect(yield* broughtBy(ada, 'long')).toEqual({ long: { drive: 'electric' } });
		})
	));

test('a script and an import get no suggestion', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const { commits: atLeast } = yield* ada.CreateHire({
				id: 'one',
				name: 'One',
				machineId: 'city'
			});
			const made = yield* ada.HireDetails({ id: 'one' }, { atLeast });
			expect(made?.record).toMatchObject({ drive: null, longest: null, hours: null });
			const [row] = yield* ada.PilasterImportCheck({
				of: 'Hires',
				rows: [
					{
						line: 2,
						id: null,
						own: 'row-2',
						values: { name: 'Two', machineId: 'city' },
						names: {},
						unread: []
					}
				]
			});
			expect(row).toMatchObject({ reason: null, values: { name: 'Two', machineId: 'city' } });
			for (const field of ['drive', 'longest', 'hours'])
				expect(row?.followed ?? {}).not.toHaveProperty(field);
		})
	));

test('an agent reads what a chosen record brings for the form', () => {
	const { tools } = toToolkit(PlanningApi, { expose: ['HireChoices', 'ShopChoices'] }).toolkit;
	const said = Object.values(tools).map(({ description }) => description ?? '');
	expect(said).toHaveLength(2);
	expect(said.filter((each) => each.includes('brings'))).toEqual([
		expect.stringContaining(
			' For a chosen record, brings has a first value for drive and longest. A form fills it in, and you can send it or another one.'
		)
	]);
});

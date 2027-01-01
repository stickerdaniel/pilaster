import { toToolkit } from '@alchemy.run/domain/Ai';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PlanningApi } from './testing/events.ts';
import {
	planned,
	plannedOnPostgres,
	refusal,
	unfit,
	type Client,
	type Planning
} from './testing/planning.ts';
import { startPostgres } from './testing/postgres.ts';

type Sent<Tag extends keyof Client> = Client[Tag] extends (input: infer Input) => unknown
	? Input
	: never;
type Commits = Effect.Success<ReturnType<Client['CreateRepair']>>['commits'];
type Written = { readonly commits: Commits };

const machine = {
	drive: 'electric',
	insured: false,
	longest: 240,
	hourly: 10,
	area: 'north',
	secret: false
} as const;
const stocked = Effect.fn(function* ({ ada }: Planning) {
	yield* ada.CreateShop({ id: 'north', name: 'North' });
	yield* ada.CreateMachine({ ...machine, id: 'city', name: 'City' });
	yield* ada.CreateMachine({ ...machine, id: 'road', name: 'Road', drive: 'fuel', hourly: 20 });
	yield* ada.CreateMachine({ ...machine, id: 'bare', name: 'Bare', drive: null, longest: null });
});
const plan = <A, E>(scenario: (planning: Planning) => Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(planned((planning) => Effect.andThen(stocked(planning), scenario(planning))));

const make = (client: Client, sent: Partial<Sent<'CreateRepair'>> = {}) =>
	client.CreateRepair({ id: 'one', name: 'One', machineId: 'road', ...sent });
const change = (client: Client, changes: object, revision = 1, id = 'one') =>
	client.UpdateRepair({ id, revision, changes });
const repairOf = (client: Client, { commits: atLeast }: Written, id = 'one') =>
	Effect.map(client.RepairDetails({ id }, { atLeast }), (found) => found?.record);
const stopped = <A, E>(ask: Effect.Effect<A, E>) => Effect.map(Effect.exit(ask), Exit.hasDies);

const BATTERY = unfit([['battery'], 'Choose a battery.']);

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

describe.each(['memory', 'Postgres'])('with %s', (kind) => {
	const run = <A, E>(scenario: (planning: Planning) => Effect.Effect<A, E, Scope.Scope>) => {
		const whole = (planning: Planning) => Effect.andThen(stocked(planning), scenario(planning));
		return Effect.runPromise(
			kind === 'memory' ? planned(whole) : plannedOnPostgres(postgres, whole)
		);
	};

	test('a new repair takes the drive of its machine, and another machine changes it', () =>
		run(({ ada }) =>
			Effect.gen(function* () {
				expect(yield* repairOf(ada, yield* make(ada))).toMatchObject({
					machineId: 'road',
					drive: 'fuel',
					longest: 240,
					battery: null
				});
				const changed = yield* change(ada, { machineId: 'city', battery: 'half' });
				expect(changed.reply.changed).toEqual(['battery', 'machineId', 'drive']);
				expect(yield* repairOf(ada, changed)).toMatchObject({ drive: 'electric', battery: 'half' });
			})
		));

	test('a new repair is saved with its battery in one command', () =>
		run(({ ada }) =>
			Effect.gen(function* () {
				expect(yield* refusal(make(ada, { machineId: 'city' }))).toEqual(BATTERY);
				const made = yield* make(ada, { machineId: 'city', battery: 'full' });
				expect(yield* repairOf(ada, made)).toMatchObject({ drive: 'electric', battery: 'full' });
			})
		));

	test('the check of an import names the drive and the battery that follow, and the run saves them', () =>
		run(({ ada, ended }) =>
			Effect.gen(function* () {
				const made = yield* make(ada, { machineId: 'city', battery: 'half' });
				yield* ada.RepairCount({ search: '', filters: {} }, { atLeast: made.commits });
				const rows = yield* ada.PilasterImportCheck({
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
				expect(rows).toMatchObject([
					{ id: 'one', reason: null, followed: { battery: null, drive: 'fuel' } },
					{ id: 'row-3', reason: null, followed: { drive: 'fuel', area: 'north', lentDrive: null } }
				]);
				yield* ada.RepairImport({
					id: 'import-run',
					file: 'repairs.csv',
					columns: ['Name', 'Machine'],
					rows: 2,
					parts: 1,
					existing: 'change'
				});
				yield* ada.PilasterImportRows({
					id: 'import-run',
					part: 0,
					rows: rows.map(({ line, id, revision, met, values }) => ({
						line,
						id,
						revision,
						met,
						values,
						cells: ['', 'Road'],
						reason: null
					}))
				});
				expect(yield* ended('import-run')).toMatchObject({ done: 2 });
				for (const id of ['one', 'row-3'])
					expect(yield* repairOf(ada, made, id)).toMatchObject({ drive: 'fuel', battery: null });
			})
		));
});

test('another name leaves the drive, and so does a new drive of the machine', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada);
			yield* ada.UpdateMachine({ id: 'road', revision: 1, changes: { drive: 'electric' } });
			const changed = yield* change(ada, { name: 'Two' });
			expect(changed.reply.changed).toEqual(['name']);
			expect(yield* repairOf(ada, changed)).toMatchObject({ name: 'Two', drive: 'fuel' });
		})
	));

test('the same machine again fills the drive of a repair from before the word', () =>
	plan(({ ada, repairedBefore }) =>
		Effect.gen(function* () {
			yield* repairedBefore({ id: 'one', machineId: 'road' });
			const named = yield* change(ada, { name: 'Two' });
			expect(yield* repairOf(ada, named)).toMatchObject({ drive: null });
			const changed = yield* change(ada, { machineId: 'road' }, 2);
			expect(changed.reply.changed).toEqual(['drive', 'insured', 'longest', 'area']);
			expect(yield* repairOf(ada, changed)).toMatchObject({ drive: 'fuel', insured: false });
		})
	));

test('the same machine again leaves a filled drive, also when the machine has another one by now', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada);
			const now = { drive: 'electric', insured: true } as const;
			yield* ada.UpdateMachine({ id: 'road', revision: 1, changes: now });
			const changed = yield* change(ada, { machineId: 'road', name: 'Two' });
			expect(changed.reply.changed).toEqual(['name']);
			expect(yield* repairOf(ada, changed)).toMatchObject({ drive: 'fuel', insured: false });
		})
	));

test('an empty drive is read again with the next change that names the machine', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada, { machineId: 'bare' });
			yield* ada.UpdateMachine({ id: 'bare', revision: 1, changes: { drive: 'fuel' } });
			const changed = yield* change(ada, { machineId: 'bare' });
			expect(changed.reply.changed).toEqual(['drive']);
			expect(yield* repairOf(ada, changed)).toMatchObject({ drive: 'fuel' });
		})
	));

test('another shop leaves an empty drive, although the form sends the machine along', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada, { machineId: 'bare' });
			yield* ada.UpdateMachine({ id: 'bare', revision: 1, changes: { drive: 'electric' } });
			const changed = yield* change(ada, { shop: 'North', machineId: 'bare' });
			expect(changed.reply.changed).toEqual(['shop']);
			expect(yield* repairOf(ada, changed)).toMatchObject({ drive: null, shop: 'North' });
		})
	));

test('an old repair whose drive puts a needed battery in use asks for the battery', () =>
	plan(({ ada, repairedBefore }) =>
		Effect.gen(function* () {
			yield* repairedBefore({ id: 'one', machineId: 'city' });
			expect(yield* refusal(change(ada, { machineId: 'city' }))).toEqual(BATTERY);
			const changed = yield* change(ada, { machineId: 'city', battery: 'flat' });
			expect(yield* repairOf(ada, changed)).toMatchObject({ drive: 'electric', battery: 'flat' });
		})
	));

test('a machine that leaves with its deciding field takes the drive along', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const lent = yield* make(ada, { isLent: true, lentId: 'city' });
			expect(yield* repairOf(ada, lent)).toMatchObject({ lentDrive: 'electric' });
			const back = yield* change(ada, { isLent: false });
			expect(back.reply.changed).toEqual(['isLent', 'lentId', 'lentDrive']);
			expect(yield* repairOf(ada, back)).toMatchObject({ lentId: null, lentDrive: null });
		})
	));

test('a battery is in use without a machine, when the condition names null', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const { commits: atLeast } = yield* ada.CreateOffer({
				id: 'one',
				name: 'One',
				battery: 'Spare'
			});
			expect((yield* ada.OfferDetails({ id: 'one' }, { atLeast }))?.record).toMatchObject({
				drive: null,
				battery: 'Spare'
			});
			const fuelled = ada.CreateOffer({
				id: 'two',
				name: 'Two',
				machineId: 'road',
				battery: 'Spare'
			});
			expect(yield* refusal(fuelled)).toEqual(
				unfit([['battery'], 'Leave this empty. It is only used while Drive is Electric or empty.'])
			);
		})
	));

test('the head of the shop and the clerk get the same repair, from a new one, a change, a command of its own and a run', () =>
	plan(({ ada, as, ended }) =>
		Effect.gen(function* () {
			const clerk = yield* as('cleo', 'write battery', 'see drive');
			const [first, second] = yield* Effect.forEach([ada, clerk], (who) =>
				Effect.gen(function* () {
					const id = who === ada ? 'head' : 'clerk';
					const seen: unknown[] = [];
					const note = ({ commits }: Written) =>
						Effect.map(repairOf(ada, { commits }, id), (repair) => {
							const { drive, battery, insured, longest, area } = repair ?? {};
							seen.push([drive, battery, insured, longest, area]);
						});
					yield* note(yield* make(who, { id }));
					yield* note(yield* change(who, { machineId: 'bare' }, 1, id));
					const swapped = yield* who.SwapMachine({ id, machineId: 'road' });
					yield* note(swapped);
					yield* who.SwapMachineOnMany({
						id: `run-${id}`,
						chosen: { ids: [id] },
						machineId: 'bare'
					});
					expect(yield* ended(`run-${id}`, who)).toMatchObject({ done: 1 });
					yield* note(swapped);
					return seen;
				})
			);
			expect(first).toEqual([
				['fuel', null, false, 240, 'north'],
				[null, null, false, null, 'north'],
				['fuel', null, false, 240, 'north'],
				[null, null, false, null, 'north']
			]);
			expect(second).toEqual(first);
		})
	));

test('a command that answers the whole record takes the drive of the new machine', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada, { machineId: 'city', battery: 'half' });
			const swapped = yield* ada.SwapMachine({ id: 'one', machineId: 'road' });
			expect(yield* repairOf(ada, swapped)).toMatchObject({ drive: 'fuel', battery: null });
			expect(yield* refusal(ada.SwapMachine({ id: 'one', machineId: 'city' }))).toEqual(BATTERY);
		})
	));

test('a command that changes the machine without an input for it stops, and so does one that answers another drive', () =>
	plan(({ ada, heard }) =>
		Effect.gen(function* () {
			yield* make(ada, { machineId: 'city', battery: 'half' });
			expect(yield* stopped(ada.MoveMachine({ id: 'one', to: 'road' }))).toBe(true);
			expect(heard.join()).toContain(
				'MoveMachine changes machineId of Repair, and drive follows from it. Take machineId as an input of the command'
			);
			expect(yield* stopped(ada.SetDrive({ id: 'one' }))).toBe(true);
			expect(heard.join()).toContain(
				'SetDrive changes drive of Repair, and drive follows from machineId. Take drive out of its answer'
			);
		})
	));

test('a command that takes the machine away needs no input for it, and empties the drive', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateOffer({ id: 'one', name: 'One', machineId: 'city' });
			const { commits: atLeast } = yield* ada.ReturnMachine({ id: 'one' });
			expect((yield* ada.OfferDetails({ id: 'one' }, { atLeast }))?.record).toMatchObject({
				machineId: null,
				drive: null
			});
		})
	));

test('a length that the field does not take is refused at the machine', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* ada.CreateMachine({
				...machine,
				id: 'long',
				name: 'Long',
				drive: 'fuel',
				longest: 300
			});
			const refused = unfit([
				['machineId'],
				'Longest does not take the value of this Machine. Choose another one.'
			]);
			expect(yield* refusal(make(ada, { machineId: 'long' }))).toEqual(refused);
			yield* make(ada);
			expect(yield* refusal(change(ada, { machineId: 'long' }))).toEqual(refused);
		})
	));

test('a drive that somebody sends is an unknown input, alone and beside its machine', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada);
			for (const sent of [{ drive: 'fuel' }, { machineId: 'city', drive: 'fuel' }])
				expect(yield* stopped(change(ada, sent))).toBe(true);
			const made = { id: 'two', name: 'Two', machineId: 'road', drive: 'fuel' };
			expect(yield* stopped(ada.CreateRepair(made))).toBe(true);
			expect(yield* stopped(change(ada, { machineId: 'road' }))).toBe(false);
		})
	));

test('one "Add" with two machines gives each loan its own price, and a new note leaves an old one empty', () =>
	plan(({ ada, bringLoans }) =>
		Effect.gen(function* () {
			const { commits: atLeast } = yield* ada.AddLoan({
				machine: ['city', 'road'],
				shop: ['north']
			});
			const loanOf = (id: string, at = atLeast) =>
				Effect.map(ada.LoanDetails({ id }, { atLeast: at }), (found) => found?.record);
			expect(yield* loanOf('city:north')).toMatchObject({ hourly: 10, area: 'north' });
			expect(yield* loanOf('road:north')).toMatchObject({ hourly: 20, area: 'north' });
			const changes = { note: 'By hand' };
			const noted = yield* ada.UpdateLoan({ id: 'city:north', revision: 1, changes });
			expect(yield* loanOf('city:north', noted.commits)).toMatchObject({ hourly: 10, ...changes });
			yield* bringLoans([{ machine: 'bare', shop: 'north', hourly: null, area: null }]);
			const old = yield* ada.UpdateLoan({ id: 'bare:north', revision: 1, changes });
			expect(yield* loanOf('bare:north', old.commits)).toMatchObject({ hourly: null, ...changes });
		})
	));

test('a check over a copied length is refused at the machine that brings it', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			const text = 'The machine runs for less time.';
			const long = { machineId: 'road', hours: 250 };
			expect(yield* refusal(make(ada, long))).toEqual(unfit([['machineId'], text]));
			yield* make(ada, { machineId: 'bare', hours: 250 });
			expect(yield* refusal(change(ada, { machineId: 'road' }))).toEqual(
				unfit([['machineId'], text])
			);
			yield* make(ada, { id: 'two' });
			expect(yield* refusal(change(ada, { hours: 250 }, 1, 'two'))).toEqual(unfit([[], text]));
		})
	));

test('the history names the drive beside the machine', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada, { machineId: 'city', battery: 'half' });
			const { commits: atLeast } = yield* change(ada, { machineId: 'road' });
			const found = yield* ada.RepairDetails({ id: 'one' }, { atLeast });
			const [last] = found?.history ?? [];
			expect(last?.changes.map(({ field }) => field)).toEqual(['battery', 'machineId', 'drive']);
		})
	));

test('an earlier state names the drive that follows its machine, and an archived machine takes it out', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada, { machineId: 'city', battery: 'half' });
			const { commits: atLeast } = yield* change(ada, { machineId: 'road' });
			const earlier = (after: Commits) =>
				Effect.map(ada.RepairDetails({ id: 'one', past: 1 }, { atLeast: after }), (found) =>
					found?.past?.stays.map(({ field, why }) => `${field} ${why}`)
				);
			expect(yield* earlier(atLeast)).toEqual(
				['drive', 'insured', 'longest', 'area'].map((field) => `${field} copied`)
			);
			const archived = yield* ada.ArchiveMachine({ id: 'city' });
			expect(yield* earlier([...atLeast, ...archived.commits])).toEqual(['machineId gone']);
		})
	));

test('an earlier state without a machine names no copy', () =>
	plan(({ ada }) =>
		Effect.gen(function* () {
			yield* make(ada);
			const { commits: atLeast } = yield* change(ada, { isLent: true, lentId: 'road' });
			const found = yield* ada.RepairDetails({ id: 'one', past: 1 }, { atLeast });
			expect(found?.past?.values).toMatchObject({ isLent: false, lentId: null });
			expect(found?.past?.stays).toEqual([]);
		})
	));

test('a script brings a repair with the drive of its row', () =>
	plan(({ ada, bringRepairs }) =>
		Effect.gen(function* () {
			const row = { machineId: 'road', createdAt: Date.UTC(2015, 2, 1) };
			const brought = yield* bringRepairs([
				{ ...row, id: 'one', name: 'One', drive: 'electric', battery: 'half' },
				{ ...row, id: 'two', name: 'Two' }
			]);
			expect(brought).toMatchObject({ brought: 2, left: [], differs: [] });
			const made = yield* make(ada, { id: 'three' });
			expect(yield* repairOf(ada, made)).toMatchObject({ drive: 'electric', battery: 'half' });
			expect(yield* repairOf(ada, made, 'two')).toMatchObject({ drive: null, battery: null });
		})
	));

test('an agent reads where the drive comes from', () => {
	const { tools } = toToolkit(PlanningApi, {
		expose: ['CreateRepair', 'UpdateRepair', 'AddLoan', 'UpdateLoan']
	}).toolkit;
	const said = Object.values(tools).map(({ description }) => description ?? '');
	for (const line of [
		'drive is copied from machineId.drive, and no command takes it.',
		'hourly is copied from machine.hourly, and no command takes it.'
	])
		expect(said.filter((each) => each.includes(line))).toHaveLength(2);
});

test('an agent reads that the server copies what a chosen record brings', () => {
	const { tools } = toToolkit(PlanningApi, {
		expose: ['LoanChoices', 'ShopChoices']
	}).toolkit;
	const said = Object.values(tools).map(({ description }) => description ?? '');
	expect(said).toHaveLength(2);
	expect(said.filter((each) => each.includes('brings'))).toEqual([
		expect.stringContaining(
			' For a chosen record, brings has its values for hourly and area. The server copies them at the save, and nobody sends them.'
		)
	]);
});

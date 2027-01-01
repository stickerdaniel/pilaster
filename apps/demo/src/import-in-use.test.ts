import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import type * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { Events, Outings } from '../../../packages/source-domain/src/testing/events.ts';
import {
	planned,
	plannedOnPostgres,
	sold,
	type Planning
} from '../../../packages/source-domain/src/testing/planning.ts';
import { startPostgres } from '../../../packages/source-domain/src/testing/postgres.ts';
import { changeIn, fateOf } from '../../../packages/ui/src/import/already-view.ts';
import { bookOf, startOf, summaryOf, tick, treat } from '../../../packages/ui/src/import/book.ts';
import { checked } from '../../../packages/ui/src/import/checking.ts';
import { targetsOf } from '../../../packages/ui/src/import/columns.ts';
import { happensTo } from '../../../packages/ui/src/import/rows-view.ts';
import type { Takes } from '../../../packages/ui/src/import/takes.ts';
import { boundIn } from '../../../packages/ui/src/testing/written.ts';

const EMPTY = 'Leave this empty. It is only used while Tickets is For sale.';
const HEADS = ['Name', 'Tickets', 'Price', 'Seats'];
const { name, tickets, price, seats } = Events.schema.fields;
const { kind, place, covered, fee, size } = Outings.schema.fields;

const takesOf = async (
	schema: Admin.RecordSchema,
	fields: Readonly<Record<string, Schema.Top>>
): Promise<Takes> => {
	const field = await boundIn(fields);
	return {
		schema,
		types: fieldTypes,
		by: 'name',
		targets: targetsOf(Object.entries(fields).map(([id, each]) => Admin.fieldOf(id, each))),
		closed: [],
		secrets: [],
		counted: [],
		required: [],
		field,
		fits: () => true,
		titleOf: (id) => field(id).title
	};
};
const TAKES = {
	Events: await takesOf(Events.schema, { name, tickets, price, seats }),
	Outings: await takesOf(Outings.schema, { name, kind, place, covered, fee, size })
};

const checkedAs = Effect.fn(function* (
	of: keyof typeof TAKES,
	{ ada }: Planning,
	heads: readonly string[],
	rows: ReadonlyArray<readonly string[]>
) {
	const book = yield* bookOf(
		{ name: 'file.csv', size: 1, key: 'file', text: '', signs: [','] },
		TAKES[of],
		{ heads, rows: rows.map((cells, at) => ({ line: at + 2, cells })) }
	);
	treat(book, 'change');
	const ask = (asked: readonly Admin.ImportAsked[]) => ada.PilasterImportCheck({ of, rows: asked });
	const check = Stream.runDrain(checked(book, ask as never));
	yield* check;
	const listed = () => {
		const { changes, following } = summaryOf(book).already;
		return [...changes, ...following].map((change) => {
			const [today, next] = changeIn(book, change);
			return [`${change.field} ${fateOf(change, next)}`, today || 'empty', next || 'empty'];
		});
	};
	const ticked = (field: string, isTicked: boolean) => {
		tick(book, field, isTicked);
		return check;
	};
	return { book, listed, ticked };
});
const checkedIn = (planning: Planning, ...rows: ReadonlyArray<readonly string[]>) =>
	checkedAs('Events', planning, HEADS, rows);

const imported = Effect.fn(function* (
	planning: Planning,
	...rows: ReadonlyArray<readonly string[]>
) {
	const { ada, ended } = planning;
	const { book, ticked } = yield* checkedIn(planning, ...rows);
	const emptiedIn = () => summaryOf(book).already.following.map(({ field, rows }) => [field, rows]);
	yield* ticked('tickets', false);
	const emptiedWithoutTickets = emptiedIn();
	yield* ticked('tickets', true);
	const { counts, groups } = summaryOf(book);
	const emptied = emptiedIn();
	const { id, existing, parts } = startOf(book);
	yield* ada.EventImport({
		id,
		file: 'events.csv',
		columns: HEADS,
		rows: rows.length,
		parts: parts.count,
		existing
	});
	for (const part of Array.from({ length: parts.count }).keys())
		yield* ada.PilasterImportRows({ id, part, rows: parts.at(part) });
	yield* ended(id);
	return {
		counts,
		emptied,
		emptiedWithoutTickets,
		groups: groups.map(({ field, text, rows }) => [field, text, rows.length]),
		record: (yield* ada.EventDetails({ id: 'fair' }))?.record
	};
});

const stocked = Effect.fn(function* ({ ada }: Planning) {
	const made = yield* ada.CreateEvent(sold);
	yield* ada.EventCount({ search: '', filters: {} }, { atLeast: made.commits });
});

const scope = Scope.makeUnsafe();
let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await Effect.runPromise(Effect.provideService(startPostgres, Scope.Scope, scope));
}, 120_000);
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));

describe.each(['memory', 'Postgres'])('the page of an import with %s', (kind) => {
	const run = <A, E>(scenario: (planning: Planning) => Effect.Effect<A, E, Scope.Scope>) =>
		Effect.runPromise(
			kind === 'memory' ? planned(scenario) : plannedOnPostgres(postgres, scenario)
		);

	test('leaves out a free event whose file keeps the stored price and seats', () =>
		run((planning) =>
			Effect.gen(function* () {
				yield* stocked(planning);
				const { counts, groups, record } = yield* imported(planning, ['Fair', 'Free', '12', '80']);
				expect(counts).toMatchObject({ wrong: 1, change: 0 });
				expect(groups).toEqual([['price', EMPTY, 1]]);
				expect(record).toMatchObject({ tickets: 'sold', price: 12, seats: 80, revision: 1 });
				const { book, listed } = yield* checkedIn(planning, ['Fair', 'Free', '12', '80']);
				expect(listed()).toEqual([]);
				expect(summaryOf(book).already.stuck).toBe(1);
			})
		));

	test('names the price and the seats that a free event loses', () =>
		run((planning) =>
			Effect.gen(function* () {
				yield* stocked(planning);
				const { counts, emptied, emptiedWithoutTickets, record } = yield* imported(planning, [
					'Fair',
					'Free',
					'',
					''
				]);
				expect(counts).toMatchObject({ wrong: 0, change: 1 });
				expect(emptied).toEqual([
					['price', 1],
					['seats', 1]
				]);
				expect(emptiedWithoutTickets).toEqual([]);
				expect(record).toMatchObject({ tickets: 'free', price: null, seats: null });
			})
		));

	test('says at the row which fields it changes and which it empties', () =>
		run((planning) =>
			Effect.gen(function* () {
				yield* stocked(planning);
				const { book } = yield* checkedIn(
					planning,
					['Fair', 'Free', '', ''],
					['Other', 'Free', '', '']
				);
				const said = () => book.rows.map((row) => happensTo(book, row));
				expect(said()).toEqual(['Will change Tickets, and empty Price and Seats', 'New']);
				tick(book, 'tickets', false);
				expect(said()).toEqual(['Will stay as it is', 'New']);
			})
		));

	test('says that a price without its tick is emptied, whatever the file says', () =>
		run((planning) =>
			Effect.gen(function* () {
				yield* stocked(planning);
				const { book, listed, ticked } = yield* checkedIn(planning, ['Fair', 'Free', '15', '']);
				expect(listed()).toEqual([['price will change in 1 row', '12', '15']]);
				yield* ticked('price', false);
				expect(summaryOf(book).counts).toMatchObject({ change: 1, wrong: 0 });
				expect(listed()).toEqual([
					['tickets will change in 1 row', 'For sale', 'Free'],
					['price will change in 1 row', '12', '15'],
					['price will be emptied in 1 row', '12', 'empty'],
					['seats will be emptied in 1 row', '80', 'empty']
				]);
			})
		));

	test('lists no field whose cell is as it was, and says when that field is emptied', () =>
		run((planning) =>
			Effect.gen(function* () {
				yield* stocked(planning);
				const { ada } = planning;
				const made = yield* ada.CreateEvent({ ...sold, id: 'gala', name: 'Gala' });
				yield* ada.EventCount({ search: '', filters: {} }, { atLeast: made.commits });
				const { book, listed, ticked } = yield* checkedIn(
					planning,
					['Fair', 'Free', '12', ''],
					['Gala', 'For sale', '15', '80']
				);
				expect(listed()).toEqual([['price will change in 1 row', '12', '15']]);
				expect(summaryOf(book).counts).toMatchObject({ change: 1, wrong: 1 });
				yield* ticked('price', false);
				expect(summaryOf(book).counts).toMatchObject({ change: 1, same: 1, wrong: 0 });
				expect(listed()).toEqual([
					['tickets will change in 1 row', 'For sale', 'Free'],
					['price will change in 1 row', '12', '15'],
					['price will be emptied in 1 row', '12', 'empty'],
					['seats will be emptied in 1 row', '80', 'empty']
				]);
			})
		));

	test('takes the price of a row whose event keeps its tickets for sale', () =>
		run((planning) =>
			Effect.gen(function* () {
				yield* stocked(planning);
				const { book, listed, ticked } = yield* checkedIn(planning, ['Fair', 'Free', '15', '']);
				expect(summaryOf(book).counts).toMatchObject({ change: 0, wrong: 1 });
				yield* ticked('tickets', false);
				expect(summaryOf(book).counts).toMatchObject({ change: 1, wrong: 0 });
				expect(listed()).toEqual([
					['price will change in 1 row', '12', '15'],
					['tickets will change in 1 row', 'For sale', 'Free']
				]);
				yield* ticked('tickets', true);
				expect(summaryOf(book).counts).toMatchObject({ change: 0, wrong: 1 });
			})
		));

	test('names no field that the person may not see', () =>
		run((planning) =>
			Effect.gen(function* () {
				const { ada, as } = planning;
				const bo = yield* as('bo', 'see seats');
				const made = yield* ada.CreateEvent({ ...sold, seats: null, pay: 'cash' });
				yield* ada.EventCount({ search: '', filters: {} }, { atLeast: made.commits });
				const [row] = yield* bo.PilasterImportCheck({
					of: 'Events',
					rows: [
						{
							id: null,
							line: 2,
							own: 'file-2',
							values: { name: 'Fair', tickets: 'free' },
							names: {},
							unread: []
						}
					]
				});
				expect(row).toMatchObject({ followed: { price: null, pay: null }, reason: null });
			})
		));

	test('names the cell that it cannot read, and answers for each other row', () =>
		run((planning) =>
			Effect.gen(function* () {
				yield* stocked(planning);
				const { counts, record } = yield* imported(
					planning,
					['Fair', 'Free', 'abc', ''],
					['Other', 'Free', '', '']
				);
				expect(counts).toMatchObject({ open: 0, wrong: 1, new: 1 });
				expect(record).toMatchObject({ tickets: 'sold', price: 12, revision: 1 });
			})
		));

	test('names a maker that no record has at its cell', () =>
		run(({ ada }) =>
			Effect.gen(function* () {
				yield* ada.CreateMaker({ id: 'acme', name: 'ACME', secret: false });
				const made = yield* ada.CreateEvent({ ...sold, makerId: 'acme' });
				yield* ada.EventCount({ search: '', filters: {} }, { atLeast: made.commits });
				const row = { id: null, unread: [] };
				const [unknown, other] = yield* ada.PilasterImportCheck({
					of: 'Events',
					rows: [
						{
							...row,
							line: 2,
							own: 'file-2',
							values: { name: 'Fair', tickets: 'free' },
							names: { makerId: 'Nobody' }
						},
						{
							...row,
							line: 3,
							own: 'file-3',
							values: { name: 'Other', tickets: 'free' },
							names: {}
						}
					]
				});
				expect(unknown?.refusals).toEqual([
					{ fields: ['makerId'], text: 'No maker is called Nobody.' }
				]);
				expect(other).toMatchObject({ revision: null, reason: null });
			})
		));

	describe('with a fixed value for a field out of use', () => {
		const ALL = ['Name', 'Kind', 'Place', 'Covered', 'Fee'];
		const LAKE = 'Leave this at In the house. It is only used while Kind is A trip or A camp.';
		const swum = Effect.fn(function* ({ ada }: Planning) {
			const swim = { id: 'swim', name: 'Swimming', kind: 'trip', place: 'lake' } as const;
			const rest = { covered: false, fee: 5, size: 'big', room: null, plan: null } as const;
			const made = yield* ada.CreateOuting({ ...swim, ...rest });
			yield* ada.OutingCount({ search: '', filters: {} }, { atLeast: made.commits });
		});

		test('names the value that a field gets', () =>
			run((planning) =>
				Effect.gen(function* () {
					yield* swum(planning);
					const { book, listed } = yield* checkedAs(
						'Outings',
						planning,
						['Name', 'Kind'],
						[['Swimming', 'A lesson']]
					);
					expect(summaryOf(book).counts).toMatchObject({ change: 1, wrong: 0 });
					expect(listed()).toEqual([
						['kind will change in 1 row', 'A trip', 'A lesson'],
						['place will be set in 1 row', 'At the lake', 'In the house'],
						['covered will be set in 1 row', 'No', 'Yes'],
						['fee will be set in 1 row', '5', '0'],
						['size will be set in 1 row', 'Big', 'Small']
					]);
					expect(book.rows.map((row) => happensTo(book, row))).toEqual([
						'Will change Kind, and set Place to In the house, Covered to Yes and 2 more'
					]);
				})
			));

		test('says that a place without its tick gets its fixed value', () =>
			run((planning) =>
				Effect.gen(function* () {
					yield* swum(planning);
					const { book, listed, ticked } = yield* checkedAs(
						'Outings',
						planning,
						['Name', 'Kind', 'Place', 'Covered', 'Fee', 'Size'],
						[['Swimming', 'A lesson', 'In the house', 'Yes', '0', 'Small']]
					);
					const following = () => summaryOf(book).already.following.map(({ field }) => field);
					expect(following()).toEqual([]);
					yield* ticked('place', false);
					expect(listed()).toContainEqual([
						'place will be set in 1 row',
						'At the lake',
						'In the house'
					]);
					expect(book.rows.map((row) => happensTo(book, row))).toEqual([
						'Will change Kind, Covered and 2 more, and set Place to In the house'
					]);
					yield* ticked('kind', false);
					expect(following()).toEqual([]);
				})
			));

		test('says that a size without its tick follows the place, while the place changes', () =>
			run((planning) =>
				Effect.gen(function* () {
					yield* swum(planning);
					const { book, listed, ticked } = yield* checkedAs(
						'Outings',
						planning,
						['Name', 'Kind', 'Place', 'Size'],
						[['Swimming', 'A camp', 'In the house', 'Small']]
					);
					yield* ticked('size', false);
					expect(listed()).toContainEqual(['size will be set in 1 row', 'Big', 'Small']);
					yield* ticked('place', false);
					expect(summaryOf(book).counts).toMatchObject({ change: 1, wrong: 0 });
					expect(summaryOf(book).already.following).toEqual([]);
				})
			));

		test('takes a row with the fixed values and refuses each other value at its field', () =>
			run((planning) =>
				Effect.gen(function* () {
					yield* swum(planning);
					const { book } = yield* checkedAs('Outings', planning, ALL, [
						['Swimming', 'A lesson', 'In the house', 'Yes', '0'],
						['Maths', 'A lesson', 'In the house', 'Yes', '0'],
						['Choir', 'A lesson', '', '', ''],
						['Chess', 'A lesson', 'At the lake', '', ''],
						['Swimming', 'A lesson', '', 'No', '']
					]);
					const { counts, groups } = summaryOf(book);
					expect(counts).toMatchObject({ change: 1, new: 2, wrong: 2 });
					expect(groups.map(({ field, text, rows }) => [field, text, rows.length])).toEqual([
						['place', LAKE, 1],
						['covered', 'Leave this at Yes. It is only used while Kind is A trip or A camp.', 1]
					]);
				})
			));
	});
});

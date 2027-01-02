import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { expect, test } from 'vitest';
import { summaryOf, tick } from '../../../packages/ui/src/import/book.ts';
import { club } from './testing/member-files.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

test('the check names the later of two rows with one email, before the server reads the first', () =>
	run(
		Effect.gen(function* () {
			const { checkedOf, imported } = yield* club();
			const { book, wrong } = yield* checkedOf(
				['Name', 'Email'],
				['Ada', 'ada@club.test'],
				['Bo', 'bo@club.test'],
				['Ada again', ' ADA@club.test'],
				['No email', ''],
				['None either', '']
			);
			const said = 'The Email stands in line 2 too.';
			expect(wrong()).toEqual([[4, 1, said]]);
			expect(summaryOf(book).counts).toMatchObject({ new: 4, wrong: 1 });
			expect(yield* imported(book)).toEqual([[4, said]]);
		})
	));

test('a row that stays out takes no value from a later one', () =>
	run(
		Effect.gen(function* () {
			const { checkedOf, imported } = yield* club();
			const { book, wrong } = yield* checkedOf(
				['Name', 'Email', 'Number'],
				['Ada', 'ada@club.test', 'seven'],
				['Bo', 'ada@club.test', '7']
			);
			expect(wrong().map(([line]) => line)).toEqual([2]);
			expect((yield* imported(book)).map(([line]) => line)).toEqual([2]);
		})
	));

test('a row that stays out takes no ID from a later one', () =>
	run(
		Effect.gen(function* () {
			const { ada, checkedOf, imported, recordOf } = yield* club();
			for (const id of ['a', 'b']) {
				const { commits } = yield* ada.CreateMember({ id, name: id, email: `${id}@club.test` });
				yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
			}
			const { book, wrong } = yield* checkedOf(
				['ID', 'Email'],
				['a', 'new@club.test'],
				['b', 'new@club.test'],
				['b', 'bea@club.test']
			);
			const said = [3, 1, 'The Email stands in line 2 too.'] as const;
			expect(wrong()).toEqual([said]);
			expect(yield* imported(book)).toEqual([[said[0], said[2]]]);
			expect(yield* recordOf('b')).toMatchObject({ email: 'bea@club.test' });
		})
	));

test.each(['hidden', 'readOnly'] as const)(
	'the answer to a guest has a %s number as its rule says',
	(number) =>
		run(
			Effect.gen(function* () {
				const { ada, gil } = yield* club({ number });
				const { commits } = yield* ada.CreateMember({ id: 'a', name: 'Ada', email: '', number: 7 });
				yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
				const row = { names: {}, unread: [] };
				const [changed, made] = yield* gil.PilasterImportCheck({
					of: 'Members',
					rows: [
						{ ...row, line: 2, id: 'a', own: 'x', values: { email: 'ada@club.test' } },
						{ ...row, line: 3, id: null, own: 'y', values: { name: 'Bo', email: 'bo@club.test' } }
					]
				});
				const isShown = number === 'readOnly';
				expect(changed?.unique).toEqual({ email: 'ada@club.test', ...(isShown && { number: 7 }) });
				expect(made?.unique).toEqual({ email: 'bo@club.test', ...(isShown && { number: null }) });
			})
		)
);

const unique = [['number', 'crewId']] as const;

test('two rows with one number in one crew are named, also when a row sends the crew alone', () =>
	run(
		Effect.gen(function* () {
			const { ada, checkedOf, imported } = yield* club({ unique });
			for (const id of ['a', 'b', 'c']) {
				const { commits } = yield* ada.CreateMember({
					id,
					name: id,
					number: id === 'c' ? 8 : 7,
					crewId: id === 'a' ? 'blue' : null
				});
				yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
			}
			const { book, wrong } = yield* checkedOf(
				['ID', 'Name', 'Crew'],
				['a', 'Ada', 'red'],
				['c', 'Cy', 'red'],
				['b', 'Bo', 'red']
			);
			const said = 'The Number and the Crew stand together in line 2 too.';
			expect(wrong()).toEqual([[4, 2, said]]);
			tick(book, 'crewId', false);
			expect(wrong()).toEqual([]);
			tick(book, 'crewId', true);
			expect(yield* imported(book)).toEqual([[4, said]]);
		})
	));

test('a crew that the person leaves as it is counts with the new number of the row', () =>
	run(
		Effect.gen(function* () {
			const { ada, checkedOf, imported, recordOf } = yield* club({ unique });
			for (const [id, number, crewId] of [
				['a', 1, 'blue'],
				['b', 2, 'red']
			] as const) {
				const { commits } = yield* ada.CreateMember({ id, name: id, number, crewId });
				yield* ada.MemberCount({ search: '', filters: {} }, { atLeast: commits });
			}
			const { book, wrong } = yield* checkedOf(
				['ID', 'Number', 'Crew'],
				['a', '7', 'red'],
				['b', '7', 'red']
			);
			expect(wrong().map(([line]) => line)).toEqual([3]);
			tick(book, 'crewId', false);
			expect(wrong()).toEqual([]);
			expect(yield* imported(book)).toEqual([]);
			expect(yield* recordOf('a')).toMatchObject({ number: 7, crewId: 'blue' });
			expect(yield* recordOf('b')).toMatchObject({ number: 7, crewId: 'red' });
		})
	));

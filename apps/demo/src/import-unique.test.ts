import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import * as Stream from 'effect/Stream';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { openMembers } from '../../../packages/source-domain/src/testing/members.ts';
import { bookOf, startOf, summaryOf, tick, treat } from '../../../packages/ui/src/import/book.ts';
import { checked } from '../../../packages/ui/src/import/checking.ts';
import { targetsOf } from '../../../packages/ui/src/import/columns.ts';
import { boundIn } from '../../../packages/ui/src/testing/written.ts';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const club = Effect.fn(function* (options: Parameters<typeof openMembers>[0] = {}) {
	const opened = yield* openMembers(options);
	const { ada, ended, Members } = opened;
	for (const id of ['red', 'blue']) yield* ada.CreateCrew({ id, name: id });
	const { schema } = Members;
	const { name, email, number, crewId } = schema.fields;
	const fields = { name, email, number, crewId };
	const field = yield* Effect.promise(() => boundIn(fields));
	const id = Admin.fieldOf('id', schema.fields.id);
	const takes = {
		schema,
		types: fieldTypes,
		by: undefined,
		targets: [
			{ field: id, title: 'ID', names: ['ID'], others: [] },
			...targetsOf(Object.entries(fields).map(([key, each]) => Admin.fieldOf(key, each)))
		],
		closed: [],
		secrets: [],
		counted: [],
		required: [],
		field,
		fits: () => true,
		titleOf: (key: string) => field(key).title
	};
	const checkedOf = Effect.fn(function* (
		heads: readonly string[],
		...rows: ReadonlyArray<readonly string[]>
	) {
		const book = yield* bookOf(
			{ name: 'members.csv', size: 1, key: 'file', text: '', signs: [','] },
			takes,
			{ heads, rows: rows.map((cells, at) => ({ line: at + 2, cells })) }
		);
		treat(book, 'change');
		yield* Stream.runDrain(
			checked(book, (asked) => ada.PilasterImportCheck({ of: 'Members', rows: asked }) as never)
		);
		const wrong = () => {
			const { groups, faultsOf } = summaryOf(book);
			return groups.flatMap(({ rows, column }) =>
				rows.map((row) => [row.line, column, ...faultsOf(row).map(({ whole }) => whole)])
			);
		};
		return { book, wrong };
	});
	const imported = Effect.fn(function* (book: Effect.Success<ReturnType<typeof bookOf>>) {
		const { id, existing, parts } = startOf(book);
		const [rows] = [parts.at(0)];
		yield* ada.MemberImport({
			id,
			file: 'members.csv',
			columns: [...book.heads],
			rows: rows.length,
			parts: 1,
			existing
		});
		yield* ada.PilasterImportRows({ id, part: 0, rows });
		yield* ended(id);
		const left = yield* ada.PilasterImportLeft({ id, after: null });
		return left.rows.map(({ line, reason }) => [line, reason]);
	});
	return { ...opened, checkedOf, imported };
});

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

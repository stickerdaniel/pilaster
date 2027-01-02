import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import * as Admin from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { openMembers } from '../../../../packages/source-domain/src/testing/members.ts';
import { bookOf, startOf, summaryOf, treat } from '../../../../packages/ui/src/import/book.ts';
import { checked } from '../../../../packages/ui/src/import/checking.ts';
import { targetsOf } from '../../../../packages/ui/src/import/columns.ts';
import { boundIn } from '../../../../packages/ui/src/testing/written.ts';

type Opened = Effect.Success<ReturnType<typeof openMembers>>;

export const importsOf = Effect.fn(function* ({
	ada,
	ended,
	Members
}: Pick<Opened, 'ada' | 'ended' | 'Members'>) {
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
	return { checkedOf, imported };
});

export const club = Effect.fn(function* (options: Parameters<typeof openMembers>[0] = {}) {
	const opened = yield* openMembers(options);
	for (const id of ['red', 'blue']) yield* opened.ada.CreateCrew({ id, name: id });
	return { ...opened, ...(yield* importsOf(opened)) };
});

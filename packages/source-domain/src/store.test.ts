import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { RecordStore, type Selection } from './store.ts';

const Part = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	price: Schema.NullOr(Schema.Int)
});
type Part = typeof Part.Type;

const shape = {
	name: 'Parts',
	schema: Part,
	search: ['name'],
	filters: ['name'],
	sorts: ['name', 'price']
};
const everything: Selection<Part> = { where: {} };
const rowOf = (part: Part, seq = 1, stream = `Part/${part.id}`) => ({
	id: part.id,
	row: part,
	stream,
	seq
});

const tableWith = (parts: readonly Part[]) =>
	Effect.runSync(
		Effect.gen(function* () {
			const table = yield* Effect.flatMap(RecordStore, (store) => store.table(shape));
			yield* table.write(parts.map((part) => rowOf(part)));
			return table;
		}).pipe(Effect.provide(RecordStore.layerMemory))
	);

const walk = (parts: readonly Part[], by: 'name' | 'price', descending: boolean, take = 2) => {
	const table = tableWith(parts);
	const read = (after: string | null) =>
		Effect.runSync(table.page(everything, { by, descending }, after, take));
	const pages = [read(null)];
	for (let next = pages[0]?.next; next; next = pages.at(-1)?.next) pages.push(read(next));
	const last = Effect.runSync(table.lastCursor(everything, { by, descending }, take));
	return { pages, read, last };
};

const part = (id: string, name: string, price: number | null) => ({ id, name, price });
const PARTS = [
	part('e', 'bolt', 3),
	part('b', 'Bolt', 3),
	part('d', '', 3),
	part('a', 'axle', null),
	part('c', 'Cog: a:b', null),
	part('f:1%3A', 'cog', 1),
	part('g', '', 7)
];
const idsIn = (pages: ReadonlyArray<{ readonly entries: readonly Part[] }>) =>
	pages.flatMap(({ entries }) => entries.map(({ id }) => id));

test.each([
	['price', false, ['f:1%3A', 'b', 'd', 'e', 'g', 'a', 'c']],
	['price', true, ['g', 'e', 'd', 'b', 'f:1%3A', 'c', 'a']],
	['name', false, ['a', 'b', 'e', 'f:1%3A', 'c', 'd', 'g']],
	['name', true, ['c', 'f:1%3A', 'e', 'b', 'a', 'g', 'd']]
] as const)(
	'sorted by %s, descending %s: every row stands on one page, equal ones by id, empty ones last',
	(by, descending, expected) => {
		const { pages, read, last } = walk(PARTS, by, descending);
		expect(idsIn(pages)).toEqual(expected);
		expect(pages.at(-1)).toEqual(read(last));
		for (const [index, { previous }] of pages.entries())
			if (index > 0) expect(read(previous).entries).toEqual(pages[index - 1]?.entries);
		expect(pages[0]?.previous).toBeNull();
	}
);

test.each([1, 2, 5, 6, 7])('the last page of %i rows is the last one that holds a row', (count) => {
	const { pages, read, last } = walk(PARTS.slice(0, count), 'name', false);
	expect(pages).toHaveLength(Math.ceil(count / 2));
	expect(read(last)).toEqual(pages.at(-1));
});

test.each(['zzz', 'x:a', ':'])('the cursor %s is refused by a list of numbers', (cursor) => {
	const table = tableWith(PARTS);
	const refused = Effect.runSync(
		Effect.flip(table.page(everything, { by: 'price', descending: false }, cursor, 2))
	);
	expect(refused).toMatchObject({ _tag: 'CursorRefused' });
});

test('a write that comes twice or late leaves the newest row, also when the row is gone', () => {
	const table = tableWith([]);
	const write = (...writes: Parameters<typeof table.write>[0]) =>
		Effect.runSync(table.write(writes));
	const rows = () => Effect.runSync(table.all(everything));
	const [first, second, third] = [1, 2, 3].map((price) => part('a', 'axle', price)) as [
		Part,
		Part,
		Part
	];
	write(rowOf(first, 1), rowOf(third, 3));
	write(rowOf(second, 2), rowOf(third, 3));
	expect(rows()).toEqual([third]);
	write(rowOf(first, 1), rowOf(second, 2), rowOf(third, 3));
	expect(rows()).toEqual([third]);

	const moved = part('a', 'axle', 4);
	write(rowOf(moved, 1, 'Part/elsewhere'));
	write(rowOf(third, 3));
	expect(rows()).toEqual([moved]);

	write({ id: 'a', row: null, stream: 'Part/elsewhere', seq: 2 });
	write(rowOf(moved, 1, 'Part/elsewhere'));
	expect(rows()).toEqual([]);
	expect(Effect.runSync(table.count(everything))).toBe(0);
});

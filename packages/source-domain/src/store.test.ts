import * as Context from 'effect/Context';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { folded, refersTo, type After, type RecordSchema } from '#repo/core/internal';
import type { Settled, TakenLine } from './run-rows.ts';
import { RecordStore, type Selection, type TableShape } from './store.ts';
import { startPostgres } from './testing/postgres.ts';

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
const rowOf = <Row extends { readonly id: string }>(
	row: Row,
	seq = 1,
	stream = `Part/${row.id}`
) => ({ id: row.id, row, stream, seq });

const scope = Scope.makeUnsafe();
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.provideService(effect, Scope.Scope, scope));

let postgres: Effect.Success<typeof startPostgres>;
beforeAll(async () => {
	postgres = await run(startPostgres);
}, 120_000);
afterAll(() => run(Scope.close(scope, Exit.void)));

const STORES = {
	memory: Effect.succeed(RecordStore.layerMemory),
	Postgres: Effect.suspend(() => Effect.map(postgres.emptyDatabase, ({ store }) => store))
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
const idsIn = (
	pages: ReadonlyArray<{ readonly entries: ReadonlyArray<{ readonly id: string }> }>
) => pages.flatMap(({ entries }) => entries.map(({ id }) => id));

const Tool = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	price: Schema.NullOr(Schema.Number),
	spare: Schema.Boolean,
	note: Schema.optional(Schema.String),
	marks: Schema.Array(Schema.String),
	sizes: Schema.Array(Schema.Struct({ width: Schema.Number, labels: Schema.Array(Schema.String) })),
	place: Schema.NullOr(Schema.Struct({ shelf: Schema.String, row: Schema.NullOr(Schema.Int) })),
	bought: Schema.NullOr(Schema.DateTimeUtc)
});
type Tool = typeof Tool.Type;

const day = (date: string) => DateTime.makeUnsafe(date);
const plain = {
	price: null,
	spare: false,
	marks: [],
	sizes: [],
	place: null,
	bought: null
} as const;
const TOOLS: readonly Tool[] = [
	{
		...plain,
		id: 'saw',
		name: 'Säge',
		price: 12.5,
		spare: true,
		note: 'sharp',
		marks: ['old', 'red'],
		sizes: [
			{ width: 2, labels: ['S'] },
			{ width: 9, labels: ['L', 'XL'] }
		],
		place: { shelf: 'A', row: 1 },
		bought: day('2026-05-01T00:00:00Z')
	},
	{
		...plain,
		id: 'drill',
		name: 'Drill 100%',
		price: 70,
		marks: ['red'],
		sizes: [{ width: 2, labels: [] }],
		place: { shelf: 'B', row: null },
		bought: day('2026-06-01T00:00:00Z')
	},
	{ ...plain, id: 'laser', name: 'Laser_x', price: 0.1, note: '' },
	{ ...plain, id: 'tape', name: '\u{1F4CF} tape' },
	{ ...plain, id: 'wide', name: 'Ｗide', marks: ['half \uD83D \0'] }
];

const FILTERS: ReadonlyArray<readonly [Selection<Tool>['where'], readonly string[]]> = [
	[{}, ['drill', 'laser', 'saw', 'tape', 'wide']],
	[{ name: 'Säge' }, ['saw']],
	[{ name: 'säge' }, []],
	[{ price: 12.5 }, ['saw']],
	[{ price: null }, ['tape', 'wide']],
	[{ spare: true }, ['saw']],
	[{ price: { equals: 70 } }, ['drill']],
	[{ price: { not: 70 } }, ['laser', 'saw', 'tape', 'wide']],
	[{ price: { not: null } }, ['drill', 'laser', 'saw']],
	[{ note: { not: null } }, ['laser', 'saw']],
	[{ spare: { not: true } }, ['drill', 'laser', 'tape', 'wide']],
	[{ id: { in: ['saw', 'tape', 'none'] } }, ['saw', 'tape']],
	[{ price: { in: [70, 12.5] } }, ['drill', 'saw']],
	[{ id: { in: [] } }, []],
	[{ price: { notIn: [70, 0.1] } }, ['saw', 'tape', 'wide']],
	[{ id: { notIn: [] } }, ['drill', 'laser', 'saw', 'tape', 'wide']],
	[{ price: { lt: 12.5 } }, ['laser']],
	[{ price: { lte: 12.5 } }, ['laser', 'saw']],
	[{ price: { gt: 12.5 } }, ['drill']],
	[{ price: { gte: 0.1, lt: 70 } }, ['laser', 'saw']],
	[{ name: { gt: 'Laser_x' } }, ['saw', 'tape', 'wide']],
	[{ name: { lt: '\uE001' } }, ['drill', 'laser', 'saw', 'tape']],
	[{ name: { gte: '\u{1F4CF}' } }, ['tape', 'wide']],
	[{ name: { contains: '_' } }, ['laser']],
	[{ name: { contains: '%' } }, ['drill']],
	[{ name: { contains: 'ä' } }, ['saw']],
	[{ name: { startsWith: 'S' } }, ['saw']],
	[{ name: { endsWith: 'e' } }, ['saw', 'tape', 'wide']],
	[{ name: { endsWith: '' } }, ['drill', 'laser', 'saw', 'tape', 'wide']],
	[{ marks: { has: 'old' } }, ['saw']],
	[{ marks: { has: 'ol' } }, []],
	[{ marks: { has: 'half \uD83D \0' } }, ['wide']],
	[{ marks: { some: 'red' } }, ['drill', 'saw']],
	[{ marks: { some: { startsWith: 'o' } } }, ['saw']],
	[{ marks: { every: 'red' } }, ['drill', 'laser', 'tape']],
	[{ marks: { none: 'old' } }, ['drill', 'laser', 'tape', 'wide']],
	[{ marks: { isEmpty: true } }, ['laser', 'tape']],
	[{ marks: { isEmpty: false } }, ['drill', 'saw', 'wide']],
	[{ marks: { length: 1 } }, ['drill', 'wide']],
	[{ marks: { length: { gte: 1 } } }, ['drill', 'saw', 'wide']],
	[{ sizes: { some: { width: { gt: 5 } } } }, ['saw']],
	[{ sizes: { some: { labels: { has: 'XL' }, width: 9 } } }, ['saw']],
	[{ sizes: { some: { labels: { has: 'XL' }, width: 2 } } }, []],
	[{ sizes: { every: { labels: { some: { contains: 'L' } } } } }, ['laser', 'tape', 'wide']],
	[{ place: null }, ['laser', 'tape', 'wide']],
	[{ place: { shelf: 'A' } }, ['saw']],
	[{ place: { row: null } }, ['drill']],
	[{ place: { equals: { row: 1, shelf: 'A' } } }, ['saw']],
	[{ bought: day('2026-05-01T00:00:00Z') }, ['saw']],
	[{ bought: { gt: day('2026-05-15T00:00:00Z') } }, ['drill']],
	[{ AND: [{ spare: false }, { price: { gt: 1 } }] }, ['drill']],
	[{ AND: [] }, ['drill', 'laser', 'saw', 'tape', 'wide']],
	[{ OR: [{ spare: true }, { price: 70 }] }, ['drill', 'saw']],
	[{ OR: [] }, []],
	[{ NOT: { price: { gt: 1 } } }, ['laser', 'tape', 'wide']],
	[{ NOT: { marks: { has: 'red' } } }, ['laser', 'tape', 'wide']],
	[{ NOT: { OR: [{ name: { contains: 'a' } }, { place: { shelf: 'B' } }] } }, ['saw', 'wide']]
];

const HOSTILE = [
	`'; DROP TABLE "Parts"; --`,
	`" OR 1=1 --`,
	`$1 $$ \\' \\`,
	'%_\\%',
	'{"a": [null]} {1,2}',
	'nul \0 nul',
	'half \uD83D pair',
	'\u{1F4CF} tape Ｗ',
	'a.b."c"',
	':%3A:'
];

describe.each(Object.keys(STORES) as ReadonlyArray<keyof typeof STORES>)('%s', (kind) => {
	const openStore = () => run(Effect.flatMap(STORES[kind], Layer.build));
	const openTable = async <S extends RecordSchema>(
		of: TableShape<S>,
		rows: ReadonlyArray<S['Type']>,
		within = openStore()
	) => {
		const store = await within;
		const table = await run(
			Effect.provide(
				Effect.flatMap(RecordStore, (store) => store.table(of)),
				store
			)
		);
		await run(table.write(rows.map((row) => rowOf(row))));
		return table;
	};
	const tableWith = (parts: readonly Part[]) => openTable(shape, parts);

	const walk = async (
		parts: readonly Part[],
		by: 'name' | 'price',
		descending: boolean,
		take = 2
	) => {
		const table = await tableWith(parts);
		const read = (after: string | null) =>
			run(table.page(everything, { by, descending }, after, take));
		const pages = [await read(null)];
		for (let next = pages[0]?.next; next; next = pages.at(-1)?.next) pages.push(await read(next));
		const last = await run(table.lastCursor(everything, { by, descending }, take));
		return { pages, read, last };
	};

	test.each([
		['price', false, ['f:1%3A', 'b', 'd', 'e', 'g', 'a', 'c']],
		['price', true, ['g', 'e', 'd', 'b', 'f:1%3A', 'c', 'a']],
		['name', false, ['a', 'b', 'e', 'f:1%3A', 'c', 'd', 'g']],
		['name', true, ['c', 'f:1%3A', 'e', 'b', 'a', 'g', 'd']]
	] as const)(
		'sorted by %s, descending %s: every row stands on one page, equal ones by id, empty ones last',
		async (by, descending, expected) => {
			for (const take of [1, 2, 3, 7]) {
				const { pages, read, last } = await walk(PARTS, by, descending, take);
				expect(idsIn(pages)).toEqual(expected);
				expect(pages.at(-1)).toEqual(await read(last));
				for (const [index, { previous }] of pages.entries())
					if (index > 0) expect((await read(previous)).entries).toEqual(pages[index - 1]?.entries);
				expect(pages[0]?.previous).toBeNull();
			}
		}
	);

	test.each([
		['price', false],
		['price', true],
		['name', false],
		['name', true]
	] as const)(
		'sorted by %s, descending %s: a page starts behind any number of rows, and its first row leads to those above it',
		async (by, descending) => {
			const table = await tableWith(PARTS);
			const read = (after: After, take: number) =>
				run(table.page(everything, { by, descending }, after, take));
			const all = idsIn([await read(null, PARTS.length)]);
			for (const take of [1, 2, 3, 7])
				for (const at of [0, 1, 2, 5, 6, 7, 9]) {
					const page = await read(at, take);
					expect(idsIn([page])).toEqual(all.slice(at, at + take));
					expect(page.next === null).toBe(at + take >= all.length);
					expect(page.before === null).toBe(at === 0 || at >= all.length);
					if (page.previous !== null)
						expect(idsIn([await read(page.previous, take)])).toEqual(all.slice(at - take, at));
					if (page.before === null) continue;
					const above = await read({ before: page.before }, take);
					expect(idsIn([above])).toEqual(all.slice(Math.max(at - take, 0), at));
					expect(above.before === null).toBe(at <= take);
					expect(idsIn([await read(above.next, take)])).toEqual(all.slice(at, at + take));
				}
			expect(await read(0, 3)).toEqual(await read(null, 3));
		}
	);

	const NAMES = [
		'Angst',
		'Ångström',
		'Anna',
		'Arzt',
		'Ärzte',
		'Bracket 10',
		'Bracket 2',
		'Muller',
		'Müller',
		'Ostern',
		'Österreich',
		'Strasse',
		'Straße',
		'Zebra',
		'zoo'
	];
	const named = NAMES.map((name, at) => part(`p${String(at).padStart(2, '0')}`, name, at));

	test.each([false, true])(
		'names with marks stand beside the same letters without them, descending %s, on each page and behind any row',
		async (descending) => {
			const expected = (descending ? named.toReversed() : named).map(({ id }) => id);
			const shuffled = [...named.slice(8), ...named.slice(0, 8)];
			for (const take of [1, 2, 4]) {
				const { pages, read, last } = await walk(shuffled, 'name', descending, take);
				expect(idsIn(pages)).toEqual(expected);
				expect(pages.at(-1)).toEqual(await read(last));
				for (const [index, { previous }] of pages.entries())
					if (index > 0) expect((await read(previous)).entries).toEqual(pages[index - 1]?.entries);
			}
			const table = await tableWith(shuffled);
			for (const at of [1, 4, 8, 11]) {
				const order = { by: 'name', descending };
				const page = await run(table.page(everything, order, at, 3));
				expect(idsIn([page])).toEqual(expected.slice(at, at + 3));
				const above = { before: page.before ?? '' };
				expect(idsIn([await run(table.page(everything, order, above, 3))])).toEqual(
					expected.slice(Math.max(at - 3, 0), at)
				);
			}
		}
	);

	test('a row that gets another name after a person read the list moves to its new place', async () => {
		const table = await tableWith([part('a', 'Arzt', 1), part('b', 'Müller', 2)]);
		const inOrder = () => run(table.page(everything, { by: 'name', descending: false }, null, 5));
		const foundBy = (term: string) =>
			run(table.all({ where: {}, search: { term, fields: ['name'], refers: {} } }));
		expect(idsIn([await inOrder()])).toEqual(['a', 'b']);
		expect(await foundBy('arzt')).toHaveLength(1);
		await run(
			table.write([{ id: 'a', row: part('a', 'Österreich', 1), stream: 'Part/a', seq: 2 }])
		);
		expect(idsIn([await inOrder()])).toEqual(['b', 'a']);
		expect(await foundBy('arzt')).toEqual([]);
		expect(await foundBy('osterr')).toHaveLength(1);
	});

	test('a name of marks alone stands with the empty ones, and its cursor leads on', async () => {
		const parts = [
			part('a', 'axle', 1),
			part('b', '\u0308', 2),
			part('c', '', 3),
			part('d', 'x', 4)
		];
		expect(idsIn((await walk(parts, 'name', false, 1)).pages)).toEqual(['a', 'd', 'b', 'c']);
	});

	test('an address with a name as it was written leads to the place of this name', async () => {
		const table = await tableWith(named);
		const order = { by: 'name', descending: false };
		const page = await run(table.page(everything, order, 'ärzte:p04', 2));
		expect(page.entries.map(({ name }) => name)).toEqual(['Bracket 10', 'Bracket 2']);
	});

	test.each([
		['muller', ['Muller', 'Müller']],
		['müller', ['Muller', 'Müller']],
		['MÜLL', ['Muller', 'Müller']],
		['strasse', ['Strasse', 'Straße']],
		['straß', ['Strasse', 'Straße']],
		['arzt', ['Arzt', 'Ärzte']],
		['mueller', []]
	])('the search for %s finds %j, and so does a filter by a text', async (term, expected) => {
		const table = await tableWith(named);
		const namesIn = async (selection: Selection<Part>) =>
			(await run(table.all(selection))).map(({ name }) => name);
		for (const as of ['words', 'text', 'start'] as const)
			expect(
				await namesIn({ where: {}, search: { term, fields: ['name'], refers: {}, as } })
			).toEqual(expected);
		expect(await namesIn({ where: {}, contains: { name: [{ contains: term }] } })).toEqual(
			expected
		);
	});

	test('a filter by a whole value finds the exact text alone', async () => {
		const table = await tableWith(named);
		for (const name of ['Muller', 'Müller', 'Strasse', 'Straße'])
			expect((await run(table.all({ where: { name } }))).map(({ name }) => name)).toEqual([name]);
	});

	test.each([1, 2, 5, 6, 7])(
		'the last page of %i rows is the last one that holds a row',
		async (count) => {
			const { pages, read, last } = await walk(PARTS.slice(0, count), 'name', false);
			expect(pages).toHaveLength(Math.ceil(count / 2));
			expect(await read(last)).toEqual(pages.at(-1));
		}
	);

	test.each(['zzz', 'x:a', ':'])(
		'the cursor %s is refused by a list of numbers',
		async (cursor) => {
			const table = await tableWith(PARTS);
			for (const after of [cursor, { before: cursor }]) {
				const refused = await run(
					Effect.flip(table.page(everything, { by: 'price', descending: false }, after, 2))
				);
				expect(refused).toMatchObject({ _tag: 'CursorRefused' });
			}
		}
	);

	test('a cursor keeps its place when its row is gone, and also when no row is left', async () => {
		const table = await tableWith(PARTS);
		const order = { by: 'price', descending: false };
		const { next } = await run(table.page(everything, order, null, 3));
		await run(table.write([{ id: 'd', row: null, stream: 'Part/d', seq: 2 }]));
		const after = await run(table.page(everything, order, next, 3));
		expect(idsIn([after])).toEqual(['e', 'g', 'a']);
		const none = { where: { id: 'none' } };
		expect(await run(table.page(none, order, next, 3))).toEqual({
			entries: [],
			previous: null,
			before: null,
			next: null
		});
		expect(await run(table.lastCursor(none, order, 3))).toBeNull();
	});

	test('a write that comes twice or late leaves the newest row, also when the row is gone', async () => {
		const table = await tableWith([]);
		const write = (...writes: Parameters<typeof table.write>[0]) => run(table.write(writes));
		const rows = () => run(table.all(everything));
		const [first, second, third] = [1, 2, 3].map((price) => part('a', 'axle', price)) as [
			Part,
			Part,
			Part
		];
		await write(rowOf(first, 1), rowOf(third, 3));
		await write(rowOf(second, 2), rowOf(third, 3));
		expect(await rows()).toEqual([third]);
		await write(rowOf(first, 1), rowOf(second, 2), rowOf(third, 3));
		expect(await rows()).toEqual([third]);

		const moved = part('a', 'axle', 4);
		await write(rowOf(moved, 1, 'Part/elsewhere'));
		await write(rowOf(third, 3));
		expect(await rows()).toEqual([moved]);

		await write({ id: 'a', row: null, stream: 'Part/elsewhere', seq: 2 });
		await write(rowOf(moved, 1, 'Part/elsewhere'));
		expect(await rows()).toEqual([]);
		expect(await run(table.count(everything))).toBe(0);
	});

	test('a row that lacks its past takes the same number once more, and a whole row does not', async () => {
		const table = await tableWith([]);
		const write = (name: string, seq: number, lacksPast = false) =>
			run(table.write([{ ...rowOf(part('a', name, 1), seq), lacksPast }]));
		const standing = async () => {
			const [held] = (await run(table.standing(['a', 'nobody']))).values();
			return [held?.row?.name, held?.seqIn('Part/a'), held?.lacksPast];
		};
		await write('after a gap', 3, true);
		expect(await standing()).toEqual(['after a gap', 3, true]);
		await write('too old', 2);
		await write('after a gap again', 3, true);
		expect(await standing()).toEqual(['after a gap', 3, true]);
		await write('from all events', 3);
		await write('too late', 3);
		expect(await standing()).toEqual(['from all events', 3, false]);
		await write('the next one', 4);
		expect(await standing()).toEqual(['the next one', 4, false]);
	});

	test.runIf(kind === 'Postgres')(
		'the rows of one write stand together or not at all',
		async () => {
			const table = await tableWith([part('a', 'axle', 1)]);
			const unfit = new Proxy(part('b', 'bolt', 1), {
				get: (row, field) => {
					if (field === 'name') throw new Error('nobody can read this row');
					return Reflect.get(row, field);
				}
			});
			const writes = [rowOf(part('a', 'later', 2), 2), rowOf(unfit)];
			expect(
				Exit.isFailure(await run(Effect.exit(Effect.suspend(() => table.write(writes)))))
			).toBe(true);
			expect(await run(table.all(everything))).toEqual([part('a', 'axle', 1)]);
		}
	);

	const tools = { name: 'Tools', schema: Tool, search: ['name'], filters: [], sorts: ['name'] };

	test('every kind of filter finds the same rows', async () => {
		const table = await openTable(tools, TOOLS);
		const found = await Promise.all(
			FILTERS.map(async ([where]) => [where, idsIn([{ entries: await run(table.all({ where })) }])])
		);
		expect(found).toEqual(FILTERS);
		const counts = await Promise.all(FILTERS.map(([where]) => run(table.count({ where }))));
		expect(counts).toEqual(FILTERS.map(([, ids]) => ids.length));
	});

	test('a tally counts the chosen rows by the value of a field, the empty value too, and gives the largest parts first', async () => {
		const table = await openTable(tools, [
			...TOOLS,
			{ ...plain, id: 'awl', name: 'Säge', price: 70, spare: true }
		]);
		const counted = (by: 'name' | 'price' | 'spare', selection: Selection<Tool>, most = 100) =>
			run(table.tally(selection, by, most));
		const tally = async (
			by: 'name' | 'price' | 'spare',
			selection: Selection<Tool> = { where: {} }
		) => {
			const { count, parts } = await counted(by, selection);
			expect(count).toBe(await run(table.count(selection)));
			return new Map(parts.map(({ value, count }) => [value, count]));
		};
		expect(await tally('name')).toEqual(
			new Map([
				['Säge', 2],
				['Drill 100%', 1],
				['Laser_x', 1],
				['\u{1F4CF} tape', 1],
				['Ｗide', 1]
			])
		);
		expect(await tally('price')).toEqual(
			new Map([
				[null, 2],
				[70, 2],
				[12.5, 1],
				[0.1, 1]
			])
		);
		expect(await tally('spare', { where: { price: { gt: 1 } } })).toEqual(
			new Map([
				[true, 2],
				[false, 1]
			])
		);
		const search = { term: 'säge', fields: ['name'], refers: {} };
		expect(await tally('price', { where: {}, search })).toEqual(
			new Map([
				[12.5, 1],
				[70, 1]
			])
		);
		expect(await tally('name', { where: { id: 'none' } })).toEqual(new Map());

		const largest = (by: 'name' | 'price', most: number) => counted(by, { where: {} }, most);
		expect(await largest('name', 3)).toMatchObject({
			count: 6,
			parts: [
				{ value: 'Säge', count: 2 },
				{ value: 'Drill 100%', count: 1 },
				{ value: 'Laser_x', count: 1 }
			]
		});
		expect((await largest('price', 3)).parts).toMatchObject([
			{ value: 70, count: 2 },
			{ value: null, count: 2 },
			{ value: 0.1, count: 1 }
		]);
	});

	test('the words in use are those of the chosen rows, each once and as they were written', async () => {
		const hostile = { ...plain, id: 'hostile', name: 'hostile', marks: HOSTILE };
		const table = await openTable(tools, [...TOOLS, hostile]);
		const words = async (selection: Selection<Tool>) =>
			(await run(table.words(selection, 'marks'))).toSorted();
		expect(await words({ where: { id: { in: ['saw', 'drill'] } } })).toEqual(['old', 'red']);
		expect(
			await words({ where: { NOT: { marks: { has: 'old' } }, id: { not: 'hostile' } } })
		).toEqual(['half \uD83D \0', 'red']);
		expect(await words({ where: { id: 'laser' } })).toEqual([]);
		expect(await words({ where: { id: 'hostile' } })).toEqual(HOSTILE.toSorted());
		await run(table.write([{ id: 'saw', row: null, stream: 'Part/saw', seq: 2 }]));
		expect(await words({ where: { id: { not: 'hostile' } } })).toEqual(['half \uD83D \0', 'red']);
	});

	test('a search in a list finds a part of one word and no two words together', async () => {
		const table = await openTable({ ...tools, search: ['marks'] }, TOOLS);
		const found = async (term: string) => {
			const search = { term, fields: ['marks'], refers: {} };
			return idsIn([{ entries: await run(table.all({ where: {}, search })) }]);
		};
		expect(await found('re')).toEqual(['drill', 'saw']);
		expect(await found('old,red')).toEqual([]);
	});

	test('a row comes back as it was written, with its lists, times and missing values', async () => {
		const table = await openTable(tools, TOOLS);
		const rows = await run(table.all({ where: {} }));
		expect(rows).toEqual(TOOLS.toSorted((a, b) => (a.id < b.id ? -1 : 1)));
	});

	test.each([
		['SÄGE', ['name'], ['saw']],
		['0%', ['name'], ['drill']],
		['r_x', ['name'], ['laser']],
		['\u{1F4CF}', ['name'], ['tape']],
		['Ｗ', ['name'], ['wide']],
		['12.5', ['name', 'price'], ['saw']],
		['l', ['id', 'name'], ['drill', 'laser']],
		['', ['name'], ['drill', 'laser', 'saw', 'tape', 'wide']],
		['s', [], []]
	])('the search for %s in %j finds text in any letter case', async (term, fields, expected) => {
		const table = await openTable(tools, TOOLS);
		const search = { term, fields, refers: {} };
		expect(idsIn([{ entries: await run(table.all({ where: {}, search })) }])).toEqual(expected);
	});

	test('a search finds a row by its text or by the id of a record that it refers to', async () => {
		const table = await openTable(tools, TOOLS);
		const refers = { id: ['tape'], note: ['sharp'], marks: ['half \uD83D \0'] };
		const search = { term: 'drill', fields: ['name'], refers };
		expect(idsIn([{ entries: await run(table.all({ where: {}, search })) }])).toEqual([
			'drill',
			'saw',
			'tape',
			'wide'
		]);
	});

	test('a search finds a row by a related record that another table finds', async () => {
		const store = openStore();
		const Label = Schema.Struct({ id: Schema.String, spare: Schema.Boolean });
		const labels = [
			{ id: 'old', spare: true },
			{ id: 'red', spare: false }
		];
		await openTable(
			{ ...shape, name: 'Labels', schema: Label, search: [], sorts: [] },
			labels,
			store
		);
		const table = await openTable(tools, TOOLS, store);
		const search = {
			term: 'tape',
			fields: ['note'],
			refers: {
				id: { table: tools.name, where: {}, fields: ['name'] },
				marks: {
					table: 'Labels',
					where: { id: { in: ['old', 'red'] }, spare: true } as Selection<Tool>['where']
				}
			}
		};
		expect(idsIn([{ entries: await run(table.all({ where: {}, search })) }])).toEqual([
			'saw',
			'tape'
		]);
	});

	test.each([
		['drill 100%', ['name'], ['drill']],
		['100% drill', ['name'], ['drill']],
		['  ILL \n\t dr ', ['name'], ['drill']],
		['sharp sage', ['name', 'note'], ['saw']],
		['sage sharp sage', ['note', 'name'], ['saw']],
		['sharp sage', ['name'], []],
		['sage drill', ['name', 'note'], []],
		['"drill"', ['name'], []],
		['drill -sage', ['name'], []]
	])('the words of %j in %j stand in any order and field', async (term, fields, expected) => {
		const table = await openTable(tools, TOOLS);
		const selection = { where: {}, search: { term, fields, refers: {} } };
		expect(idsIn([{ entries: await run(table.all(selection)) }])).toEqual(expected);
		expect(await run(table.count(selection))).toBe(expected.length);
	});

	test.each([
		['red drill', {}, ['drill']],
		['sage red', {}, ['saw']],
		['old red', {}, ['saw']],
		['old drill', {}, []],
		['red drill', { spare: true }, []],
		['old sage', { spare: true }, ['saw']]
	])(
		'the words of %j stand in a row or in the related ones of %j',
		async (term, where, expected) => {
			const store = openStore();
			const Label = Schema.Struct({ id: Schema.String, spare: Schema.Boolean });
			await openTable(
				{ ...shape, name: 'Labels', schema: Label, search: ['id'], sorts: [] },
				[
					{ id: 'old', spare: true },
					{ id: 'red', spare: false }
				],
				store
			);
			const table = await openTable(tools, TOOLS, store);
			const marks = { table: 'Labels', where: where as Selection<Tool>['where'], fields: ['id'] };
			const selection = { where: {}, search: { term, fields: ['name'], refers: { marks } } };
			expect(idsIn([{ entries: await run(table.all(selection)) }])).toEqual(expected);
		}
	);

	test('eight words are sought one by one, and a longer text as a whole', async () => {
		const words = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8', 'i9'];
		const table = await tableWith([part('row', words.join(' '), 1)]);
		const isFound = async (sought: readonly string[]) => {
			const search = { term: sought.join(' '), fields: ['name'], refers: {} };
			return (await run(table.count({ where: {}, search }))) === 1;
		};
		expect(await isFound(words.slice(0, 8).toReversed())).toBe(true);
		expect(await isFound([...words.slice(0, 8).toReversed(), 'a1', 'b2'])).toBe(true);
		expect(await isFound(words)).toBe(true);
		expect(await isFound(words.toReversed())).toBe(false);
		expect(await isFound(Array.from({ length: 5000 }, (_, index) => `w${index}`))).toBe(false);
	});

	test('a title that begins with the text stands first, then the whole text, then its words', async () => {
		const names = [
			'Ash Arlo',
			'Arlo B Ash',
			'Mr Arlo Ash',
			'Arlo Ashdown',
			'Arlo Bo',
			'A Arlo Ash'
		];
		const table = await tableWith(names.map((name, index) => part(`p${index}`, name, 1)));
		const search = { term: 'arlo ash', fields: ['name'], refers: {} };
		const beginning = { ...search, as: 'start' } as const;
		const found = await run(table.find({ where: {}, search }, 'name', 4, beginning));
		expect(found.count).toBe(5);
		expect(found.entries.map(({ name }) => name)).toEqual([
			'Arlo Ashdown',
			'A Arlo Ash',
			'Mr Arlo Ash',
			'Arlo B Ash'
		]);
	});

	test('letters outside ASCII, long texts and equal beginnings keep one order', async () => {
		const names = ['Ｗ', '\u{1F4CF}', 'ä', 'Z', 'Ä', 'é', 'e', '\uE001', 'x'.repeat(9000)];
		const rows = names.flatMap((name, index) =>
			['\u{1F4CF}', 'Ｗ', 'a'].map((id) => part(`${id}${index}`, name, null))
		);
		const table = await tableWith(rows);
		const read = async (descending: boolean, after: string | null) =>
			run(table.page(everything, { by: 'name', descending }, after, 5));
		const order = ['a', 'e', 'w', 'x', 'z', '\u{1F4CF}', '\uE001'];
		for (const descending of [false, true]) {
			const pages = [await read(descending, null)];
			for (let next = pages[0]?.next; next; next = pages.at(-1)?.next)
				pages.push(await read(descending, next));
			const entries = pages.flatMap((page) => page.entries);
			expect(entries).toHaveLength(rows.length);
			const firsts = entries.map(({ name }) =>
				String.fromCodePoint(folded(name).codePointAt(0) ?? 0)
			);
			expect([...new Set(firsts)]).toEqual(descending ? order.toReversed() : order);
			const ids = entries.filter(({ name }) => name === 'Z').map(({ id }) => id);
			const up = ['a3', '\u{1F4CF}3', 'Ｗ3'];
			expect(ids).toEqual(descending ? up.toReversed() : up);
		}
	});

	test('hostile text is only a value, in a row, an id, a filter, a search and a cursor', async () => {
		const rows = HOSTILE.map((text) => part(text, text, 1));
		const table = await tableWith(rows);
		for (const text of HOSTILE) {
			const only = [part(text, text, 1)];
			const search = { term: text.toLowerCase(), fields: ['name'], refers: {} };
			expect(await run(table.all({ where: { name: text } }))).toEqual(only);
			expect(await run(table.all({ where: { id: { in: [text] } } }))).toEqual(only);
			expect(await run(table.all({ where: { name: { contains: text } } }))).toEqual(only);
			expect(await run(table.all({ where: {}, search }))).toEqual(only);
			for (const id of [[text], { table: shape.name, where: { id: { in: [text] } } }]) {
				const search = { term: '\u0001', fields: [], refers: { id } };
				expect(await run(table.all({ where: {}, search }))).toEqual(only);
			}
		}
		const read = (after: string | null) =>
			run(table.page(everything, { by: 'name', descending: false }, after, 1));
		const pages = [await read(null)];
		for (let next = pages[0]?.next; next; next = pages.at(-1)?.next) pages.push(await read(next));
		expect(idsIn(pages).toSorted()).toEqual(HOSTILE.toSorted());
		await run(table.write(HOSTILE.map((text) => rowOf(part(text, 'late', 2)))));
		expect(await run(table.count({ where: { name: 'late' } }))).toBe(0);
	});

	test('nothing brings the values of a deleted record back into a table or a run', async () => {
		const context = await run(Effect.flatMap(STORES[kind], Layer.build));
		const { deletions, runs, table: open } = Context.get(context, RecordStore);
		const of = { aggregate: 'Part', resource: 'Parts' };
		const table = await run(open({ ...shape, of }));
		const axle = part('a', 'axle', 1);
		const bolt = part('b', 'bolt', 1);
		await run(table.write([axle, bolt].map((row) => rowOf(row))));
		const lines = ['a', 'b'].map((id) => ({ id, input: `of ${id}`, settled: null }));
		const started = { person: 'ada', resource: 'Parts', action: 'ArchivePart', chosen: 2 };
		for (const name of ['before', 'after']) {
			await run(runs.enter(name, started));
			await run(runs.reads(name, 'Parts'));
		}
		await run(runs.plan('before', lines));

		await run(deletions.begin('Part', { id: 'a', by: 'ada', at: 1 }));
		await run(table.write([rowOf(part('a', 'late', 2), 2), rowOf(part('b', 'late', 2), 2)]));
		expect(await run(table.all(everything))).toEqual([axle, part('b', 'late', 2)]);
		await run(table.write([{ ...rowOf(axle, 3), row: null }]));
		expect(await run(table.all(everything))).toEqual([part('b', 'late', 2)]);
		await run(deletions.forget('Part', ['a']));
		await run(table.write([rowOf(axle)]));
		expect(await run(table.all(everything))).toEqual([part('b', 'late', 2)]);

		const inputsIn = async (name: string) =>
			(await run(runs.open(name, 9))).map(({ input }) => input);
		await run(runs.plan('after', lines));
		expect(await inputsIn('after')).toEqual(['of b']);
		expect(await inputsIn('before')).toEqual(['of a', 'of b']);
		const [ofAxle] = await run(runs.open('before', 1));
		await run(runs.erase('Parts', ['a']));
		expect(await inputsIn('before')).toEqual(['of b']);

		const line = { id: 'a', mark: ofAxle?.mark ?? '' };
		await run(runs.settle('before', [{ ...line, outcome: 'refused', reason: 'axle' }]));
		expect(await run(runs.leftOut('before'))).toEqual([
			{ id: null, settled: { outcome: 'gone', reason: null } },
			{ id: 'b', settled: null }
		]);
		await run(runs.settle('before', [{ ...line, outcome: 'done', reason: null }]));
		expect(await run(runs.leftOut('before'))).toEqual([{ id: 'b', settled: null }]);
		expect(await run(runs.stands('before'))).toMatchObject({ done: 1, settled: 1, total: 2 });
	});

	const importing = async () => {
		const context = await run(Effect.flatMap(STORES[kind], Layer.build));
		const { deletions, runs, table } = Context.get(context, RecordStore);
		const parts = await run(table({ ...shape, of: { aggregate: 'Part', resource: 'Parts' } }));
		await run(parts.all(everything));
		await run(
			runs.enter('r', { person: 'ada', resource: 'Parts', action: 'Import', chosen: null })
		);
		await run(runs.reads('r', 'Parts'));
		const take = (...lines: ReadonlyArray<Partial<TakenLine> & { readonly at: number }>) =>
			run(
				runs.take(
					'r',
					lines.map(({ at, ...more }) => ({
						at,
						line: at,
						id: `new-${at}`,
						revision: null,
						met: [],
						key: null,
						input: `of ${at}`,
						cells: `cells ${at}`,
						settled: null,
						...more
					}))
				)
			);
		const settle = async (id: string, outcome: Settled['outcome'], met: readonly string[]) => {
			const mark = (await run(runs.open('r', 9))).find((line) => line.id === id)?.mark ?? '';
			await run(runs.settle('r', [{ id, mark, outcome, reason: `why ${id}`, met }]));
		};
		const remove = async (id: string) => {
			await run(deletions.begin('Part', { id, by: 'ada', at: 1 }));
			await run(runs.erase('Parts', [id]));
		};
		const kept = async () => (await run(runs.stray('r', -1, 99))).map(({ cells }) => cells);
		return { runs, take, settle, remove, kept, seal: () => run(runs.seal('r', () => 'again')) };
	};
	const out: Settled = { outcome: 'refused', reason: 'price' };

	test('a deleted record takes along each line that has its key, refused and repeated ones too', async () => {
		const { take, seal, settle, remove, kept } = await importing();
		await take(
			{ at: 1, key: 'k', settled: out, input: null },
			{ at: 2, key: 'k' },
			{ at: 3, key: 'other', settled: out, input: null },
			{ at: 4, key: 'k' }
		);
		await seal();
		await settle('new-2', 'done', []);
		expect(await kept()).toEqual(['cells 1', 'cells 3', 'cells 4']);
		await remove('new-2');
		expect((await kept()).filter((cells) => cells !== '[]')).toEqual(['cells 3']);
	});

	test.each([
		['its line was refused', { settled: out, input: null }],
		['its line comes second', {}]
	])('a deleted record takes along the refused lines with its key when %s', async (_, more) => {
		const { take, seal, remove, kept } = await importing();
		await take(
			{ at: 0, key: 'k' },
			{ at: 1, key: 'k', settled: out, input: null },
			{ at: 2, key: 'k', id: 'ann', revision: 1, met: ['ann'], ...more },
			{ at: 3, key: 'k', met: ['twin'], settled: out, input: null },
			{ at: 4, key: 'other', settled: out, input: null },
			{ at: 5, settled: out, input: null }
		);
		await seal();
		await remove('ann');
		expect((await kept()).filter((cells) => cells !== '[]')).toEqual(['cells 4', 'cells 5']);
	});

	test('a record that met one refused line takes along the others with its key', async () => {
		const { take, seal, remove, kept } = await importing();
		await take(
			{ at: 1, key: 'k', met: ['twin'], settled: out, input: null },
			{ at: 2, key: 'k', settled: out, input: null },
			{ at: 3, key: 'other', settled: out, input: null }
		);
		await seal();
		await remove('twin');
		expect((await kept()).filter((cells) => cells !== '[]')).toEqual(['cells 3']);
	});

	test('of a key that more than 10 lines share, the first line that goes in takes along the others', async () => {
		const sharing = async (count: number, removed: string) => {
			const { take, seal, remove, kept } = await importing();
			const refused = Array.from({ length: count - 1 }, (_, at) => ({
				at,
				key: 'k',
				settled: out
			}));
			await take(...refused, { at: count, key: 'k' });
			await seal();
			await remove(removed);
			return (await kept()).filter((cells) => cells !== '[]').length;
		};
		expect(await sharing(10, 'new-1')).toBe(0);
		expect(await sharing(11, 'new-1')).toBe(10);
		expect(await sharing(11, 'new-11')).toBe(0);
	});

	test('a record that an import made outlives the deletion of one whose refused line had its key', async () => {
		const { runs, take, seal, settle, remove } = await importing();
		await take(
			{ at: 1, key: 'k', id: 'ann', revision: 1, met: ['ann'], settled: out, input: null },
			{ at: 2, key: 'k' }
		);
		await seal();
		await settle('new-2', 'done', []);
		await remove('ann');
		expect(await run(runs.made('r'))).toEqual(['new-2']);
	});

	test('a deleted record takes along the repeated lines of a line that met it', async () => {
		const { take, seal, settle, remove, kept } = await importing();
		await take({ at: 1, key: 'k' }, { at: 2, key: 'k' }, { at: 3 });
		await seal();
		await settle('new-1', 'notNow', ['by-hand']);
		await settle('new-3', 'refused', []);
		expect(await kept()).toEqual(['cells 1', 'cells 2', 'cells 3']);
		await remove('by-hand');
		expect((await kept()).filter((cells) => cells !== '[]')).toEqual(['cells 3']);
	});

	test('a line that met a record goes empty at once when the record is deleted by then', async () => {
		const { take, seal, settle, remove, kept } = await importing();
		await take({ at: 1, key: 'k' }, { at: 2, key: 'k' }, { at: 3 });
		await seal();
		await remove('by-hand');
		await settle('new-1', 'notNow', ['by-hand']);
		await settle('new-3', 'refused', []);
		expect((await kept()).filter((cells) => cells !== '[]')).toEqual(['cells 3']);
	});

	test('a part that comes after a deletion leaves neither the record nor what met it in a line', async () => {
		const { take, remove, kept } = await importing();
		await remove('gone');
		await take({ at: 1, id: 'gone' }, { at: 2, met: ['gone'] }, { at: 3 });
		expect((await kept()).filter((cells) => cells !== '[]')).toEqual(['cells 3']);
	});

	test('an import that ended takes no line, and one that ended before its last part keeps none', async () => {
		const { runs, take, seal, kept } = await importing();
		await take({ at: 1, settled: out, input: null });
		await run(runs.end('r', { how: 'canceled', reason: null }));
		expect(await kept()).toEqual([]);
		await take({ at: 2 }, { at: 3, settled: out, input: null });
		await seal();
		expect(await kept()).toEqual([]);
		expect(await run(runs.left('r'))).toMatchObject({ count: 0 });
	});

	test.each([
		['Delete', 'done'],
		['Archive', 'gone']
	])('a deleted record that a run of %s was sending counts as %s', async (action, outcome) => {
		const context = await run(Effect.flatMap(STORES[kind], Layer.build));
		const { runs } = Context.get(context, RecordStore);
		await run(runs.enter('r', { person: 'ada', resource: 'Parts', action, chosen: 2 }));
		await run(runs.reads('r', 'Parts'));
		const ids = ['sent', 'unsent'];
		await run(
			runs.plan(
				'r',
				ids.map((id) => ({ id, input: id, settled: null }))
			)
		);
		await run(runs.sending('r', 'sent', [1]));
		for (const id of ids) await run(runs.erase('Parts', [id]));
		const gone = { id: null, settled: { outcome: 'gone', reason: null } };
		expect(await run(runs.leftOut('r'))).toEqual(outcome === 'done' ? [gone] : [gone, gone]);
		expect(await run(runs.stands('r'))).toMatchObject({ settled: 2, total: 2 });
	});

	const LINKS = ['a:b', 'a%3Ab:c', 'a%:c', 'mug:acme', 'mug:spy', 'mugs:acme'];
	const linking = async () => {
		const context = await run(Effect.flatMap(STORES[kind], Layer.build));
		const store = Context.get(context, RecordStore);
		const Side = Schema.Struct({ id: Schema.String, secret: Schema.Boolean });
		const Link = Schema.Struct({ id: Schema.String, left: Schema.String, right: Schema.String });
		const plain = { search: [], sorts: [] };
		const sides = await run(
			store.table({ ...plain, filters: ['secret'], name: 'Sides', schema: Side })
		);
		const links = await run(
			store.table({
				...plain,
				filters: ['left', 'right'],
				name: 'Links',
				schema: Link,
				of: { aggregate: 'Link', resource: 'Links' }
			})
		);
		await run(
			sides.write(
				['a', 'a:b', 'a%', 'mug', 'mugs', 'acme', 'b', 'c', 'spy'].map((id) =>
					rowOf({ id, secret: id === 'spy' })
				)
			)
		);
		const plainOf = (part = '') => part.replaceAll('%3A', ':').replaceAll('%25', '%');
		await run(
			links.write(
				LINKS.map((id) => {
					const [left, right] = id.split(':').map(plainOf);
					return rowOf({ id, left: left ?? '', right: right ?? '' });
				})
			)
		);
		return { store, links };
	};

	test('links stand among the rows whose two records stand among those of another table', async () => {
		const { links } = await linking();
		const seen = { table: 'Sides', where: { secret: false } as object };
		const within = { left: seen, right: seen };
		const among = (more: object) => run(links.count({ where: {}, ...more }));
		expect(await among({})).toBe(6);
		expect(await among({ within })).toBe(5);
		expect(await among({ within: { left: seen } })).toBe(6);
		expect(await among({ within, where: { left: 'mug' } })).toBe(1);
		const all = await run(links.all({ where: { left: 'mug' }, within }));
		expect(all.map(({ id }) => id)).toEqual(['mug:acme']);
	});

	const renting = async () => {
		const store = openStore();
		const table = (
			name: string,
			fields: Schema.Struct.Fields,
			rows: ReadonlyArray<{ readonly id: string; readonly [field: string]: unknown }>
		) =>
			openTable(
				{
					name,
					schema: Schema.Struct({ id: Schema.String, ...fields }),
					search: [],
					filters: [],
					sorts: ['id'],
					...(name === 'Keys' && { ends: ['roomId', 'personId'] as const })
				},
				rows,
				store
			);
		const refers = Schema.NullOr(
			Schema.String.pipe(refersTo(() => Schema.Struct({ id: Schema.String })))
		);
		const rooms = await table('Rooms', { state: Schema.String, partOf: refers }, [
			{ id: 'attic', state: 'open', partOf: null },
			{ id: 'cellar', state: 'closed', partOf: 'attic' },
			{ id: 'hall', state: 'open', partOf: 'hall' },
			{ id: 'null', state: 'closed', partOf: null },
			{ id: 'wide \uE001', state: 'open', partOf: 'cellar' }
		]);
		await table('Bookings', { roomId: refers, until: Schema.Number }, [
			{ id: 'b1', roomId: 'attic', until: 5 },
			{ id: 'b2', roomId: 'attic', until: 9 },
			{ id: 'b3', roomId: 'hall', until: 1 },
			{ id: 'b4', roomId: null, until: 9 },
			{ id: 'b5', roomId: 'wide \uE001', until: 9 }
		]);
		await table('People', { shop: Schema.String }, [
			{ id: 'ann', shop: 'north' },
			{ id: 'attic', shop: 'north' },
			{ id: 'bob', shop: 'south' }
		]);
		await table('Keys', { roomId: refers, personId: refers }, [
			{ id: 'k1', roomId: 'attic', personId: 'bob' },
			{ id: 'k2', roomId: 'cellar', personId: 'ann' },
			{ id: 'k3', roomId: 'hall', personId: 'gone' }
		]);
		return { store: await store, rooms };
	};
	const heldBy = (table: string, where: object = {}, through = 'roomId') => ({
		table,
		through,
		where
	});

	test.each([
		['a yes', { booked: true }, ['attic', 'hall', 'wide \uE001']],
		['a no', { booked: false }, ['cellar', 'null']],
		['a no in other words', { booked: { not: true } }, ['cellar', 'null']],
		['both', { booked: { in: [true, false] } }, ['attic', 'cellar', 'hall', 'null', 'wide \uE001']],
		['neither', { booked: null }, []],
		['a condition on the other row', { later: true }, ['attic', 'wide \uE001']],
		['its opposite', { NOT: { later: true } }, ['cellar', 'hall', 'null']],
		['two of them', { booked: true, later: false }, ['hall']],
		['one beside a field', { booked: true, state: 'open' }, ['attic', 'hall', 'wide \uE001']],
		[
			'one or a field',
			{ OR: [{ booked: false }, { state: 'open' }] },
			['attic', 'cellar', 'hall', 'null', 'wide \uE001']
		],
		[
			'one or the other',
			{ OR: [{ later: true }, { booked: false }] },
			['attic', 'cellar', 'null', 'wide \uE001']
		],
		['neither one nor a field', { NOT: { OR: [{ later: true }, { state: 'closed' }] } }, ['hall']],
		['a table that names itself', { parted: true }, ['attic', 'cellar', 'hall']],
		['a link', { kept: true }, ['attic', 'cellar', 'hall']],
		['a link whose other side counts', { keptNorth: true }, ['cellar']],
		[
			'no link whose other side counts',
			{ keptNorth: false },
			['attic', 'hall', 'null', 'wide \uE001']
		]
	] as const)('rows are found by the rows that name them: %s', async (_, where, expected) => {
		const { store, rooms } = await renting();
		const has = {
			booked: heldBy('Bookings'),
			later: heldBy('Bookings', { until: { gt: 4 } }),
			parted: heldBy('Rooms', {}, 'partOf'),
			kept: heldBy('Keys'),
			keptNorth: {
				...heldBy('Keys'),
				within: { personId: { table: 'People', where: { shop: 'north' } as object } }
			}
		};
		const selection = { where: {}, asked: [{ where: where as object, has }] };
		const byId = { by: 'id', descending: false } as const;
		const idsOf = (rows: ReadonlyArray<{ readonly id: string }>) => rows.map(({ id }) => id);
		expect(idsOf(await run(rooms.all(selection)))).toEqual(expected);
		expect(await run(rooms.count(selection))).toBe(expected.length);
		expect(idsOf((await run(rooms.page(selection, byId, null, 9))).entries)).toEqual(expected);
		expect((await run(rooms.find(selection, 'id', 9))).count).toBe(expected.length);
		expect((await run(rooms.tally(selection, 'state' as 'id', 9))).count).toBe(expected.length);
		const open = Effect.map(RecordStore, ({ counts }) => counts);
		const counts = await run(Effect.provide(open, store));
		const twice = [
			{ table: 'Rooms', selection },
			{ table: 'Rooms', selection: { where: {} } }
		];
		expect(await run(counts(twice, 9))).toEqual([expected.length, 5]);
	});

	test('two lists of conditions narrow each other, and each keeps its own names', async () => {
		const { rooms } = await renting();
		const asked = [
			{ where: { held: true } as object, has: { held: heldBy('Bookings') } },
			{ where: { held: false } as object, has: { held: heldBy('Keys') } }
		];
		const found = await run(rooms.all({ where: {}, asked }));
		expect(found.map(({ id }) => id)).toEqual(['wide \uE001']);
	});

	test('a table names the links of a record, also those that were removed', async () => {
		const { store, links } = await linking();
		await run(links.write([{ id: 'mug:spy', row: null, stream: 'Link/mug:spy', seq: 2 }]));
		const named = async (side: 'left' | 'right', id: string, part: string) =>
			[
				...(await run(
					store.deletions.named('Link', {
						begins: side === 'left' ? `${part}:` : '',
						ends: side === 'right' ? `:${part}` : '',
						field: side,
						id
					})
				))
			].sort();
		expect(await named('left', 'mug', 'mug')).toEqual(['mug:acme', 'mug:spy']);
		expect(await named('left', 'a:b', 'a%3Ab')).toEqual(['a%3Ab:c']);
		expect(await named('right', 'acme', 'acme')).toEqual(['mug:acme', 'mugs:acme']);
		expect(await named('right', 'c', 'c')).toEqual(['a%3Ab:c', 'a%:c']);
		await run(store.deletions.forget('Link', ['mug:acme', 'mug:spy']));
		expect(await named('left', 'mug', 'mug')).toEqual([]);
		expect(await run(links.count({ where: {} }))).toBe(4);
	});

	test('hostile names of a table and its fields are only names', async () => {
		const names = [`x"; DROP TABLE "Parts"; --`, 'a.b', '$1', `it's`, 'id text', '__proto', 'row'];
		const schema = Schema.Struct({
			id: Schema.String,
			...Object.fromEntries(names.map((name) => [name, Schema.String]))
		}) as unknown as Schema.Struct<{ id: typeof Schema.String }>;
		for (const name of names) {
			const row = { id: 'a', ...Object.fromEntries(names.map((name) => [name, `in ${name}`])) };
			const table = await openTable({ name, schema, search: names, filters: names, sorts: names }, [
				row
			]);
			for (const field of names) {
				const where = { [field]: `in ${field}` };
				const search = { term: field.toLowerCase(), fields: [field], refers: {} };
				const order = { by: field, descending: true };
				const { entries } = await run(table.page({ where, search }, order, null, 2));
				expect(entries).toEqual([row]);
			}
		}
	});
});

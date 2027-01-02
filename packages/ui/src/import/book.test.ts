import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { afterEach, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core/internal';
import { fieldTypes } from '#repo/fields';
import { boundIn } from '../testing/written.ts';
import {
	askedOf,
	bookOf,
	chooseForAll,
	groupsIn,
	matchWith,
	settle,
	startOf,
	summaryOf,
	tick,
	treat,
	type Book
} from './book.ts';
import { changeIn } from './already-view.ts';
import { targetsOf } from './columns.ts';
import { saveCorrected, saveWrong } from './import-file.ts';
import { isRowWith } from './rows-view.ts';
import type { Takes } from './takes.ts';

const Supplier = Schema.Struct({ id: Schema.String, name: Schema.String });
const FIELDS = {
	name: Schema.String,
	sku: Schema.String.annotate({ title: 'SKU' }),
	price: Schema.Number,
	supplierId: Schema.String.annotate({
		title: 'Supplier',
		admin: { relation: () => Supplier }
	})
};
const field = await boundIn({ ...FIELDS });
const id = field('id');
const takes: Takes = {
	schema: Schema.Struct({ id: Schema.String, ...FIELDS }),
	types: fieldTypes,
	by: 'sku',
	targets: [
		{ field: id, title: 'ID', names: ['ID'], others: [] },
		...targetsOf(Object.entries(FIELDS).map(([name, schema]) => Admin.fieldOf(name, schema)))
	],
	closed: [],
	secrets: [],
	counted: [],
	required: [],
	field,
	fits: () => true,
	titleOf: (name) => (name === 'id' ? 'ID' : field(name).title)
};

const HEADS = ['Name', 'SKU', 'Price', 'Supplier'];
const bookWith = (
	rows: ReadonlyArray<readonly string[]>,
	heads: readonly string[] = HEADS,
	asked = takes
) =>
	Effect.runPromise(
		bookOf({ name: 'goods.csv', size: 1, key: 'file', text: '', signs: [','] }, asked, {
			heads,
			rows: rows.map((cells, at) => ({ line: at + 2, cells }))
		})
	);

type Asked = ReturnType<typeof askedOf>;
type Answer = Parameters<typeof settle>[2];
const NEW = {
	revision: null,
	met: [],
	how: null,
	record: null,
	labels: {},
	followed: {},
	archived: false,
	refusals: [],
	reason: null,
	unique: {}
} satisfies Partial<Answer>;
const answers = (book: Book, answer: (asked: Asked) => Partial<Answer> = () => ({})) => {
	const turns: Asked[] = [];
	while (book.open.size > 0)
		for (const row of book.rows.filter((each) => book.open.has(each))) {
			const asked = askedOf(book, row);
			turns.push(asked);
			settle(book, row, {
				...NEW,
				line: asked.line,
				id: asked.id ?? asked.own,
				values: asked.values,
				...answer(asked)
			});
		}
	return turns;
};
const sentIn = (book: Book) => {
	const { parts } = startOf(book);
	return Array.from({ length: parts.count }, (_, part) => parts.at(part));
};
const mug = (at: number, ...rest: readonly string[]) => [`Mug ${at}`, `M-${at}`, `${at}`, ...rest];

const savedBy = async (saving: Effect.Effect<void>) => {
	let blob = new Blob();
	vi.stubGlobal('document', {
		documentElement: { lang: 'en' },
		createElement: () => ({ click: () => undefined })
	});
	vi.spyOn(URL, 'createObjectURL').mockImplementation((made) => {
		blob = made as Blob;
		return 'blob:made';
	});
	await Effect.runPromise(saving);
	return (await blob.text()).split('\r\n');
};

afterEach(() => vi.unstubAllGlobals());

test('a SKU that stands twice keeps the later rows out and names the line of the first', async () => {
	const book = await bookWith([mug(1), mug(2), mug(1), mug(1)]);
	answers(book);
	const { counts, groups, faultsOf } = summaryOf(book);
	expect(counts).toMatchObject({ new: 2, wrong: 2 });
	expect(groups.map(({ text, rows }) => [text, rows.map(({ line }) => line)])).toEqual([
		['The SKU stands in an earlier line too.', [4, 5]]
	]);
	expect(groups[0]?.rows.flatMap(faultsOf).map(({ whole }) => whole)).toEqual([
		'The SKU stands in line 2 too.',
		'The SKU stands in line 2 too.'
	]);
});

test('two new rows that both get one value the record starts with go in once', async () => {
	const unique = [{ fields: ['price'], exact: [] }];
	const schema = Admin.keepUse(Schema.Struct({ id: Schema.String, ...FIELDS }), {
		when: {},
		derives: {},
		unique
	});
	const book = await bookWith([['Mug'], ['Cup']], ['Name'], { ...takes, schema });
	answers(book, () => ({ unique: { price: 5 } }));
	const { counts, groups, faultsOf } = summaryOf(book);
	expect(counts).toMatchObject({ new: 1, wrong: 1 });
	expect(groups.flatMap(({ rows }) => rows.flatMap(faultsOf)).map(({ whole }) => whole)).toEqual([
		'The Price stands in line 2 too.'
	]);
});

test('two rows that find one record by its ID and by its SKU go in once', async () => {
	const book = await bookWith(
		[
			['', 'M-1', '3'],
			['r1', '', '4']
		],
		['ID', 'SKU', 'Price']
	);
	answers(book, ({ values }) => ({
		id: 'r1',
		revision: 1,
		how: values['sku'] ? 'key' : 'id',
		record: { sku: 'M-1', price: 1 }
	}));
	treat(book, 'change');
	answers(book);
	expect(summaryOf(book).counts).toMatchObject({ change: 1, wrong: 1 });
});

test('a start has its own ID, and each new row the ID that its file and line give it', async () => {
	const [first, second] = [await bookWith([mug(1)]), await bookWith([mug(1)])];
	answers(first);
	answers(second);
	expect(startOf(first).id).toBe(startOf(first).id);
	expect(startOf(first).id).not.toBe(startOf(second).id);
	expect(sentIn(first)[0]?.[0]?.id).toBe('file-2');
	expect(sentIn(second)[0]?.[0]?.id).toBe('file-2');
});

test.each([
	['gross', [2]],
	['GRÖSSE', [2]],
	['o', [2, 3]],
	['3', [3]],
	['holm', []]
])('a person who types %j finds the rows of the lines %j', async (typed, lines) => {
	const book = await bookWith([
		['Größe S', 'M-1', '4', 'Holm'],
		['Fjord', 'Öl-2', '5', 'Holm']
	]);
	const found = book.rows.filter(isRowWith(book, 'name', typed));
	expect(found.map(({ line }) => line)).toEqual(lines);
});

test('a wrong row leaves with its cells and its reason, and with no value to write', async () => {
	const book = await bookWith([mug(1), ['Cup', 'M-9', 'x', '', '', 'loose']]);
	answers(book);
	const [part = []] = sentIn(book);
	expect(part[0]).toMatchObject({ values: { name: 'Mug 1', sku: 'M-1' }, reason: null });
	expect(part[1]).toEqual({
		line: 3,
		id: 'file-3',
		revision: null,
		met: [],
		values: {},
		cells: ['Cup', 'M-9', 'x', '', '', 'loose'],
		reason: 'It has 6 cells, and the file has 4 columns. Price: Enter a number, such as 1234.5.'
	});
});

test('no part has more than 500 rows or 250,000 letters in several rows', async () => {
	const book = await bookWith([
		...Array.from({ length: 1100 }, (_, at) => mug(at)),
		...Array.from({ length: 3 }, (_, at) => ['x'.repeat(200_000), `L-${at}`, '1'])
	]);
	answers(book);
	const parts = sentIn(book);
	expect(parts.flat()).toHaveLength(1103);
	expect(parts.map((part) => part.length)).toEqual([500, 500, 101, 1, 1]);
	expect(startOf(book).parts.good).toBe(1103);
});

test('a row that exists stays as it is until a person chooses to change it, field by field', async () => {
	const book = await bookWith([mug(1), mug(2)]);
	const found = ({ line }: Asked): Partial<Answer> => ({
		id: `r${line}`,
		revision: 4,
		how: 'key',
		values: line === 2 ? { price: 1, name: 'Mug 1' } : { price: 2 },
		record: { name: 'Old', sku: '', price: 9 }
	});
	answers(book, found);
	expect(summaryOf(book).counts).toMatchObject({ there: 2, change: 0, wrong: 0 });
	expect(sentIn(book)).toEqual([]);
	treat(book, 'change');
	expect(summaryOf(book).counts).toMatchObject({ change: 2 });
	expect(startOf(book).existing).toBe('change');
	tick(book, 'price', false);
	answers(book, found);
	expect(summaryOf(book).counts).toMatchObject({ change: 1, same: 1 });
	expect(sentIn(book).flat()).toMatchObject([{ id: 'r2', revision: 4, values: { name: 'Mug 1' } }]);
	expect(sentIn(book).flat()[0]?.values).not.toHaveProperty('price');
});

test('a value that a row sends along unchanged is no change that a person can untick', async () => {
	const book = await bookWith([mug(1)]);
	const [record, values] = [{ price: 9 }, { price: 2 }].map((each) => ({ name: 'Mug', ...each }));
	answers(book, () => ({ id: 'r1', revision: 4, how: 'key', values, record }));
	treat(book, 'change');
	expect(summaryOf(book).already.changes.map(({ field }) => field)).toEqual(['price']);
	expect(sentIn(book).flat()).toMatchObject([{ values: { name: 'Mug', price: 2 } }]);
	tick(book, 'price', false);
	answers(book, () => ({ id: 'r1', revision: 4, how: 'key', values, record }));
	expect(summaryOf(book).counts).toMatchObject({ change: 0, same: 1 });
	expect(sentIn(book).flat()).toEqual([]);
});

test('a secret that goes out of use is told as set and emptied, without its mark', async () => {
	const fields = {
		door: Admin.Choice({ key: 'Key', code: 'Code' }),
		doorCode: Schema.NullOr(Admin.Secret(Schema.String))
	};
	const field = await boundIn(fields);
	const schema = Admin.keepUse(Schema.Struct({ id: Schema.String, ...fields }), {
		when: { doorCode: { while: { door: ['code'] } } },
		derives: {}
	});
	const targets = targetsOf([Admin.fieldOf('door', fields.door)]);
	const book = await bookWith([['Key']], ['Door'], { ...takes, schema, targets, field, by: 'id' });
	answers(book, () => ({
		id: 'r1',
		revision: 4,
		how: 'key',
		record: { door: 'code', doorCode: 'sealed.mark' },
		followed: { doorCode: null }
	}));
	treat(book, 'change');
	const { following } = summaryOf(book).already;
	expect(following.map((change) => [change.field, ...changeIn(book, change)])).toEqual([
		['doorCode', 'Set', '']
	]);
});

test('a row that its SKU finds stays with its record when another cell cannot be read', async () => {
	const book = await bookWith([['Mug 1', 'M-1', 'x', '']]);
	const met = ({ values }: Asked): Partial<Answer> =>
		values['sku'] === 'M-1'
			? {
					id: 'r1',
					revision: 4,
					how: 'key',
					values: {},
					record: Object.fromEntries(
						Object.keys(values).map((name) => [name, values[name] ?? null])
					)
				}
			: {};
	answers(book, met);
	expect(summaryOf(book).counts).toMatchObject({ there: 1, new: 0, wrong: 0 });
	treat(book, 'change');
	expect(groupsIn(book).map(({ field, rows }) => [field, rows.length])).toEqual([['price', 1]]);
	tick(book, 'price', false);
	answers(book, met);
	expect(summaryOf(book).counts).toMatchObject({ same: 1, new: 0, wrong: 0 });
});

test('a field without its tick is asked for again in a row that comes in as new', async () => {
	const book = await bookWith([['Mug', 'M-1', 'x', '']]);
	const once = ({ own }: Asked) =>
		own.startsWith('file-') ? { revision: 2, how: 'file' as const, values: {} } : {};
	answers(book, once);
	treat(book, 'change');
	tick(book, 'price', false);
	answers(book, once);
	expect(summaryOf(book).counts).toMatchObject({ same: 1, wrong: 0 });
	treat(book, 'asNew');
	answers(book, once);
	expect(summaryOf(book).counts).toMatchObject({ new: 0, wrong: 1 });
	expect(groupsIn(book).map(({ field }) => field)).toEqual(['price']);
});

test('rows that only the file finds come in as new under IDs of their own', async () => {
	const book = await bookWith([mug(1), mug(2)]);
	const once = ({ own, line }: Asked) =>
		own.startsWith('file-') && line === 2 ? { revision: 2, how: 'file' as const, values: {} } : {};
	answers(book, once);
	expect(summaryOf(book).already).toMatchObject({ met: 1, before: 1, mayBeNew: 1 });
	treat(book, 'asNew');
	answers(book, once);
	expect(summaryOf(book).counts).toMatchObject({ new: 2, there: 0 });
	const ids = sentIn(book)
		.flat()
		.map((row) => row.id);
	expect(ids[0]).toBe(`${book.run}-2`);
	expect(ids[1]).toBe('file-3');
});

test('one supplier for many rows goes with them, and its file names the ID when the name fits two', async () => {
	const book = await bookWith([mug(1, 'Mill'), mug(2, 'Mill'), mug(3, 'ACME')]);
	const twins = ({ names }: Asked) =>
		['Mill', 'ACME'].includes(names['supplierId'] ?? '')
			? { refusals: [{ fields: ['supplierId'], text: `No supplier is called so.` }] }
			: {};
	answers(book, twins);
	const [group] = groupsIn(book);
	expect(group?.rows).toHaveLength(3);
	const { key = '', rows = [] } = group ?? {};
	const from = 'Mill';
	chooseForAll(
		book,
		{ key, rows: rows.slice(0, 2), from },
		{
			column: 3,
			field: 'supplierId',
			text: 'Mill',
			named: { id: 'mill-2', label: 'Mill' }
		}
	);
	const asked = answers(book, twins);
	expect(asked.map(({ names }) => names)).toEqual([
		{ supplierId: 'mill-2' },
		{ supplierId: 'mill-2' }
	]);
	expect(summaryOf(book).counts).toMatchObject({ new: 2, wrong: 1 });

	expect(await savedBy(saveCorrected(book))).toEqual([
		'"Name","SKU","Price","Supplier"',
		'"Mug 1","M-1","1","mill-2"',
		'"Mug 2","M-2","2","mill-2"',
		''
	]);
});

test('a wrong row leaves with the ID of the supplier that a person chose among two of one name', async () => {
	const book = await bookWith([
		['Cup', 'M-1', 'x', 'Mill'],
		['Mug', 'M-2', '2', 'Mill']
	]);
	answers(book);
	const named = { id: 'mill-2', label: 'Mill' };
	chooseForAll(
		book,
		{ key: 'k', rows: book.rows, from: 'Mill' },
		{ column: 3, field: 'supplierId', text: 'Mill', named }
	);
	answers(book);
	expect(await savedBy(saveWrong(book))).toContain(
		'"Cup","M-1","x","mill-2","Price: Enter a number, such as 1234.5."'
	);
	expect(sentIn(book)[0]?.map(({ cells }) => cells[3])).toEqual(['mill-2', 'mill-2']);
});

test('two choices for one wrong name both stay, and each is changed by itself', async () => {
	const book = await bookWith([mug(1, 'ACME'), mug(2, 'ACME'), mug(3, 'ACME')]);
	const [first, ...others] = book.rows;
	const to = (id: string) => ({
		column: 3,
		field: 'supplierId',
		text: id,
		named: { id, label: id }
	});
	const chosen = () => book.choices.map(({ to, rows }) => [to, rows.length]);
	chooseForAll(book, { key: 'k', rows: first ? [first] : [], from: 'ACME' }, to('reed'));
	chooseForAll(book, { key: 'k', rows: others, from: 'ACME' }, to('oak'));
	expect(chosen()).toEqual([
		['reed', 1],
		['oak', 2]
	]);
	const [one] = book.choices;
	if (one) chooseForAll(book, one, to('mill'));
	expect(chosen()).toEqual([
		['mill', 1],
		['oak', 2]
	]);
	expect(answers(book).map(({ names }) => names['supplierId'])).toEqual(['mill', 'oak', 'oak']);
});

test('another field for a column forgets what was corrected by hand in the old one', async () => {
	const book = await bookWith([mug(1, 'Mill')]);
	answers(book);
	chooseForAll(
		book,
		{ key: 'k', rows: book.rows, from: 'Mill' },
		{
			column: 3,
			field: 'supplierId',
			text: 'Mill',
			named: { id: 'mill-2', label: 'Mill' }
		}
	);
	const supplier = takes.targets.find(({ field }) => field.id === 'supplierId');
	matchWith(book, 3, undefined);
	matchWith(book, 0, supplier);
	expect(answers(book)[0]?.names).toEqual({ supplierId: 'Mug 1' });
});

test('nothing of a secret leaves the browser, also in a row that is left out or from a column that is let go', async () => {
	const PASSWORD = 'Quagmire';
	const password = Admin.fieldOf('password', Admin.Secret(Schema.String));
	const closing: Takes = {
		...takes,
		closed: targetsOf([password]).map((target) => ({ ...target, why: 'It holds a secret.' })),
		secrets: targetsOf([password])
	};
	const book = await bookWith(
		[
			['Mug 1', 'M-1', '1', PASSWORD],
			['Mug 2', 'M-2', 'much', PASSWORD]
		],
		['Name', 'SKU', 'Price', 'Password'],
		closing
	);
	const sentNow = () => {
		answers(book);
		expect(summaryOf(book).counts).toMatchObject({ new: 1, wrong: 1 });
		return JSON.stringify(sentIn(book));
	};
	const sent = sentNow();
	expect(sent).toContain('Mug 2');
	expect(sent).not.toContain(PASSWORD);
	expect((await savedBy(saveWrong(book))).join()).not.toContain(PASSWORD);
	matchWith(book, 3, undefined);
	expect(sentNow()).not.toContain(PASSWORD);
});

test.each([
	['two columns with the name of a secret', ['Password', 'password'], true],
	['a secret that is hidden from the person', ['PASSWORD', 'Colour'], false]
])('nothing leaves the browser from %s', async (_, heads, isShown) => {
	const PASSWORD = 'Quagmire';
	const secrets = targetsOf([Admin.fieldOf('password', Admin.Secret(Schema.String))]);
	const closed = isShown ? secrets.map((target) => ({ ...target, why: 'It holds a secret.' })) : [];
	const book = await bookWith(
		[['Mug 1', 'M-1', '1', PASSWORD, heads[1] === 'Colour' ? 'green' : PASSWORD]],
		['Name', 'SKU', 'Price', ...heads],
		{ ...takes, closed, secrets }
	);
	answers(book);
	const sent = JSON.stringify(sentIn(book));
	expect(sent).toContain('Mug 1');
	expect(sent).not.toContain(PASSWORD);
	expect(sent.includes('green')).toBe(!isShown);
});

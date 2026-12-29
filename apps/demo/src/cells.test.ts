import { expect, test } from 'vitest';
import {
	CellQueue,
	NO_CELLS,
	spotAfter,
	spotAtEdge,
	standing,
	withMissing,
	type Cell,
	type Held,
	type TypedCell
} from '#repo/ui/internal';

type Row = Cell['row'];
type Cells = typeof NO_CELLS;

const rowWith = (record: object, id = 'r1') =>
	({ record: { id, cost: 10, due: null, revision: 1, ...record }, labels: {} }) as unknown as Row;

const typing = (
	field: string,
	draft: string,
	{ row = rowWith({}), id = 'r1' } = {}
): TypedCell => ({
	resource: 'Repairs',
	id,
	field,
	name: 'Door',
	draft,
	label: '',
	row,
	told: null,
	place: {
		route: { _tag: 'Repairs', params: {}, search: {} },
		path: '/repairs',
		at: 'first',
		index: 0
	}
});

const ATTEMPT = { commandId: 'one' } as unknown as NonNullable<Cell['attempt']>;
const REFUSED = { reason: 'Too much.', elsewhere: false, theirs: null };
const TAKEN = { reason: '', elsewhere: false, theirs: { by: 'Fenna', text: '300' } };

const enter = (cells: Cells, ...typed: readonly TypedCell[]) =>
	CellQueue.sendNext(typed.reduce(CellQueue.typed, cells));
const looks = ({ all }: Cells) =>
	all.map(({ field, draft, stands, row }) => [field, draft, stands, row.record]);

test('a value typed over a lost save waits for the answer of that save and builds on it', () => {
	const first = enter(NO_CELLS, typing('cost', '120'));
	const [sent] = first.sent as [Cell];
	const lost = CellQueue.unanswered(first.cells, sent, ATTEMPT);
	expect(lost.again).toMatchObject({ draft: '120', attempt: ATTEMPT });
	const second = enter(lost.cells, typing('cost', '300'));
	expect(second.sent).toEqual([]);
	const stored = rowWith({ cost: 120, revision: 2 });
	const next = CellQueue.sendNext(CellQueue.saved(second.cells, lost.again, stored, () => stored));
	expect(next.sent.map(({ draft, row, attempt }) => [draft, row, attempt])).toEqual([
		['300', stored, null]
	]);
});

test('two fields of one record go one after the other, and those of two records at once', () => {
	const { cells, sent } = enter(
		NO_CELLS,
		typing('cost', '120'),
		typing('due', '2027-01-05'),
		typing('cost', '7', { id: 'r2', row: rowWith({}, 'r2') })
	);
	expect(sent.map(({ id, field }) => [id, field])).toEqual([
		['r1', 'cost'],
		['r2', 'cost']
	]);
	const stored = rowWith({ cost: 120, revision: 2 });
	const next = CellQueue.sendNext(CellQueue.saved(cells, sent[0] as Cell, stored, () => stored));
	expect(next.sent.map(({ field, row }) => [field, row])).toEqual([['due', stored]]);
});

test('a value typed over a refused one takes its place and is sent', () => {
	const { cells, sent } = enter(NO_CELLS, typing('cost', '-1'));
	const refused = CellQueue.refused(cells, sent[0] as Cell, REFUSED, rowWith({}));
	expect(looks(refused)).toEqual([['cost', '-1', 'refused', rowWith({}).record]]);
	const next = enter(refused, typing('cost', '5'));
	expect(looks(next.cells)).toEqual([['cost', '5', 'sending', rowWith({}).record]]);
});

test('a conflict asks about the newest typed value, and saving it builds on the new row', () => {
	const first = enter(NO_CELLS, typing('cost', '120'));
	const second = enter(first.cells, typing('cost', '140'));
	const theirs = rowWith({ cost: 300, revision: 2 });
	const taken = CellQueue.refused(second.cells, first.sent[0] as Cell, TAKEN, theirs);
	expect(looks(taken)).toEqual([['cost', '140', 'taken', theirs.record]]);
	const [mine] = taken.all as [Cell];
	expect(enter(taken, { ...mine, told: null }).sent.map(({ draft, row }) => [draft, row])).toEqual([
		['140', theirs]
	]);
});

const moving = (values: object, row = rowWith({})): TypedCell => ({
	...typing('', '', { row }),
	move: { values: { ...values }, labels: {}, says: 'Moved', undone: 'Moved back' }
});
const lift = (cells: Cells, row = rowWith({})) =>
	CellQueue.lifted(cells, { resource: 'Repairs', id: 'r1', row });

test('a move that waits behind a refused one is refused with it once a new row came', () => {
	const one = enter(NO_CELLS, moving({ due: 1 }));
	const [first] = one.sent as [Cell];
	const { cells } = enter(one.cells, moving({ due: 2 }));
	const theirs = rowWith({ due: 9, revision: 2 });
	const news = CellQueue.sendNext(CellQueue.refused(cells, first, REFUSED, theirs));
	expect(news.sent).toEqual([]);
	expect(news.cells.all.map(({ stands, row }) => [stands, row])).toEqual([['refused', theirs]]);
	const same = CellQueue.sendNext(CellQueue.refused(cells, first, REFUSED, first.row));
	expect(same.sent.map(({ move, row }) => [move?.values, row])).toEqual([[{ due: 2 }, first.row]]);
});

test('a refused move is told when the one behind it leaves out what was refused', () => {
	const one = enter(NO_CELLS, moving({ due: 1, room: 'Attic' }));
	const [first] = one.sent as [Cell];
	const { cells } = enter(one.cells, moving({ due: 2 }));
	const told = CellQueue.sendNext(CellQueue.refused(cells, first, REFUSED, first.row));
	expect(told.sent).toEqual([]);
	expect(told.cells.all.map(({ stands }) => stands)).toEqual(['refused']);
});

test('a move over one that waits keeps what the newer one leaves out', () => {
	const one = enter(NO_CELLS, moving({ due: 1 }));
	const two = enter(one.cells, moving({ due: 1, room: 'Attic' }));
	const three = enter(two.cells, moving({ due: 2 }));
	const waiting = three.cells.all.filter(({ stands }) => stands === 'waiting');
	expect(waiting.map(({ move }) => move?.values)).toEqual([{ due: 2, room: 'Attic' }]);
});

test('a move that is asked again leaves out what it never changed', () => {
	const begun = rowWith({ due: 0, room: 'Loft' });
	const { cells, sent } = enter(NO_CELLS, moving({ due: 1, room: 'Loft' }, begun));
	const now = rowWith({ due: 0, room: 'Studio', revision: 3 });
	const next = CellQueue.sendNext(CellQueue.again(cells, sent[0] as Cell, now));
	expect(next.sent.map(({ move, row }) => [move?.values, row])).toEqual([[{ due: 1 }, now]]);
});

test('a lifted record counts from the own move before it, never from an unseen change', () => {
	const begun = rowWith({ due: 0, room: 'Loft' });
	const { cells, sent } = enter(NO_CELLS, moving({ due: 1 }, begun));
	const [first] = sent as [Cell];
	const unseen = rowWith({ due: 9, room: 'Loft', revision: 2 });
	const lifted = lift(cells, unseen);
	expect(lifted.lifted?.row).toEqual(begun);
	const own = rowWith({ due: 1, room: 'Loft', revision: 2 });
	expect(CellQueue.saved(lifted, first, own, () => own).lifted?.row).toEqual(own);
	expect(CellQueue.refused(lifted, first, REFUSED, unseen).lifted?.row).toEqual(begun);
	expect(lift(NO_CELLS, unseen).lifted?.row).toEqual(unseen);
});

const row = (id: string) => ({ ...rowWith({}, id), id });
const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(row) as [Held['rows'][number], ...Held['rows']];
const held = (field: string): Held => ({
	at: 'first',
	seen: 0,
	rows: [a, b as typeof a, c as typeof a],
	edited: [{ id: 'b', field }]
});
const fresh = (rows: ReadonlyArray<typeof a | undefined>, near: readonly string[] = []) => ({
	rows: rows.flatMap((row) => row ?? []),
	near: new Set(near),
	narrows: (field: string) => field === 'cost',
	now: (row: typeof a) => row,
	open: undefined,
	isLong: false
});
const idsOf = (rows: ReadonlyArray<{ readonly id: string }>) => rows.map(({ id }) => id).join('');

test.each([
	['in the same order', [a, b, c], [], 'cost', 0, ''],
	['one place further down', [a, c, b], [], 'cost', 1, ''],
	['on the page after this one', [a, c, d], ['b'], 'cost', 1, ''],
	['out of the filter it was changed in', [a, c, d], [], 'cost', 0, 'b'],
	['far away by a field that no filter asks for', [a, c, d], [], 'title', 1, '']
] as const)(
	'a changed row keeps its place, and the list counts it: %s',
	(_, rows, near, field, moved, unfit) => {
		const now = standing(held(field), fresh(rows, near));
		expect([idsOf(now.rows), now.moved, [...now.unfit].join('')]).toEqual(['abc', moved, unfit]);
	}
);

const [e, x] = [row('e'), row('x')];

test.each([
	['rows read above, between and below', [x, a, b, d, c, e], 'xabdce', 0],
	['the changed row on a page that is not read', [a, c, d], 'abcd', 1],
	['the changed row further down', [a, c, d, b], 'abcd', 1],
	['a row that somebody removed', [b, c, d], 'bcd', 0],
	['the page above let go', [d, e], 'de', 0]
] as const)('a long list with a changed row goes on with %s', (_, rows, ids, moved) => {
	const now = standing(held('title'), { ...fresh(rows), isLong: true });
	expect([idsOf(now.rows), now.moved]).toEqual([ids, moved]);
});

test('changed rows at the end of a long list stay above the rows that arrive below', () => {
	const last = { ...held('title'), rows: [a, b as typeof a] };
	const now = standing(last, { ...fresh([a, c, d, e]), isLong: true });
	expect(idsOf(now.rows)).toBe('abcde');
});

test('a row that somebody removed while it was held leaves the list', () => {
	const now = standing(held('cost'), { ...fresh([a, c]), now: () => null });
	expect([idsOf(now.rows), now.moved, now.unfit.size]).toEqual(['ac', 0, 0]);
});

test('a row with an unsaved value comes back at its place', () => {
	const rows = [a, c as typeof a];
	const missing = { row: b as typeof a, index: 1 };
	expect(idsOf(withMissing(rows, [missing, missing, { row: a, index: 0 }]))).toBe('abc');
});

test('the next value is the one below, above, after or before, past the closed ones', () => {
	const grid = {
		rows: [a, b as typeof a, c as typeof a],
		fields: ['title', 'cost'],
		stopsAt: ({ id }: { readonly id: string }, field: string) => !(id === 'b' && field === 'cost')
	};
	const from = { id: 'a', field: 'cost' };
	const to = (...[at, way]: [typeof from, Parameters<typeof spotAfter>[2]]) => {
		const next = spotAfter(grid, at, way);
		return next && `${next.id} ${next.field}`;
	};
	expect(to(from, 'below')).toBe('c cost');
	expect(to({ id: 'c', field: 'cost' }, 'above')).toBe('a cost');
	expect(to(from, 'next')).toBe('b title');
	expect(to({ id: 'c', field: 'title' }, 'before')).toBe('b title');
	expect(to({ id: 'c', field: 'cost' }, 'next')).toBeUndefined();
	expect(spotAtEdge(grid, 'cost', true)).toEqual({ id: 'c', field: 'cost' });
});

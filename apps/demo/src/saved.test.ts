import { expect, test } from 'vitest';
import { applySaved, sentFrom, type Cell } from '#repo/ui/internal';
import { Shifts } from './testing/yard.ts';

type Row = Cell['row'] & { readonly seenAt?: Readonly<Record<string, number | undefined>> };

const SHIFT = { id: 's', task: 'Paint', bayId: 'a', start: 1, end: 2, revision: 1 };
const read = { record: SHIFT, labels: {}, available: {} } as unknown as Row;
const savedOn = (row: Row, record: object): Row => {
	const change = { resource: 'Shifts', id: 's', at: 1, record: { ...record }, labels: {} };
	const next = applySaved(Shifts, row, [change]);
	if (!next) throw new Error('the row is gone');
	return next;
};
const revisionFor = (row: Row, ...changed: readonly string[]) =>
	sentFrom(Shifts, row, changed)['revision' as never];

test('a save right after the row it was made on leaves nothing unseen', () => {
	const row = savedOn(read, { task: 'Wash', revision: 2 });
	expect(row.record).toEqual({ ...SHIFT, task: 'Wash', revision: 2 });
	expect(revisionFor(row, 'task', 'bayId', 'start')).toBe(2);
});

test('a save behind a change of somebody else asks for each other field from before it', () => {
	const row = savedOn(read, { task: 'Wash', revision: 3 });
	expect(revisionFor(row, 'task')).toBe(3);
	expect(revisionFor(row, 'start')).toBe(1);
	expect(revisionFor(row, 'task', 'start')).toBe(1);
	const next = savedOn(row, { start: 5, revision: 4 });
	expect(revisionFor(next, 'start')).toBe(4);
	expect(revisionFor(next, 'bayId')).toBe(1);
});

test('an answer that comes late changes only a field that nobody read since', () => {
	const row = savedOn(read, { task: 'Wash', revision: 3 });
	const late = savedOn(row, { start: 5, revision: 2 });
	expect(late.record).toEqual({ ...SHIFT, task: 'Wash', start: 5, revision: 3 });
	expect(revisionFor(late, 'start')).toBe(2);
	expect(savedOn(late, { task: 'Old', revision: 2 }).record).toEqual(late.record);
});

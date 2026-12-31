import { expect, test } from 'vitest';
import type { OwnRun } from '#repo/core/internal';
import { answerOfRun, leftOutOf, savesOf, titleOfRun, type RunKit } from './run-texts.ts';

const kit = {
	noun: { one: 'product', other: 'products' },
	actionNamed: () => undefined,
	filterTitle: (name: string) => (name === 'Late' ? 'Due' : name)
} as unknown as RunKit;

const ended = (how: 'done' | 'stopped', rest: Partial<OwnRun> = {}, reason: unknown = null) =>
	({
		id: 'import-1',
		resource: 'Products',
		action: 'Import',
		began: 0,
		count: 9612,
		done: 9612,
		left: 0,
		stands: { _tag: 'Ended', how, at: 1, reason },
		...rest
	}) as unknown as OwnRun;

test('an import names what it brings, and never the server as the one who ended it', () => {
	expect(titleOfRun(ended('done'), kit)).toBe('Import 9,612 products');
	expect(titleOfRun(ended('done', { count: 1 }), kit)).toBe('Import 1 product');
	const missing = (came: number, of: number) =>
		answerOfRun(ended('stopped', { done: 0 }, { _tag: 'FileMissing', came, of }), kit);
	expect(missing(3, 5)).toBe(
		'The file did not arrive. 3 of 5 parts came, and nothing was imported.'
	);
	expect(missing(0, 1)).toBe(
		'The file did not arrive. 0 of 1 part came, and nothing was imported.'
	);
});

test('a run that lost a filter names it by its title', () => {
	const lost = { _tag: 'FieldUnseen', field: 'Late' };
	expect(answerOfRun(ended('stopped', { done: 0 }, lost), kit)).toContain(
		'the filter "Due" is closed to you'
	);
});

test('the rows that stay out are counted beside those that go in', () => {
	const run = ended('done', { leftOut: 388 });
	expect(leftOutOf(run)).toBe(388);
	expect(answerOfRun(run, kit)).toBe('9,612 done, 388 left out.');
});

test('the file of an import counts each row that stayed out, also those that a stop left', () => {
	const saves = (leftOut: number, left = 0) => savesOf(ended('done', { leftOut, left }));
	expect(saves(0)).toBeUndefined();
	expect(saves(1)).toBe('Save the wrong row');
	expect(saves(388)).toBe('Save the 388 wrong rows');
	expect(saves(3, 1917)).toBe('Save the 1,920 rows that stayed out');
	expect(saves(0, 1)).toBe('Save the row that stayed out');
	const missing = { _tag: 'FileMissing', came: 1, of: 2 };
	expect(savesOf(ended('stopped', { leftOut: 0, left: 5 }, missing))).toBeUndefined();
});

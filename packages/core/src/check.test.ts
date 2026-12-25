import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { unfitIn } from './index.ts';

const values = { from: 9, to: 3 };
const told = (...args: Parameters<typeof Schema.makeFilter<typeof values>>) =>
	unfitIn([Schema.makeFilter(...args)], values).map(({ at, text }) => [at, text]);
const isRight = ({ from, to }: typeof values) => from < to;

test('a check says its reason and its fields in the ways of effect', () => {
	expect(told(isRight, { message: 'Ends too early.' })).toEqual([[[], 'Ends too early.']]);
	expect(told(isRight, { expected: 'an end after the start' })).toEqual([
		[[], 'Enter an end after the start.']
	]);
	expect(told((all) => isRight(all) || 'Too early.')).toEqual([[[], 'Too early.']]);
	expect(
		told(() => [
			{ path: ['from'], issue: 'Turn them round.' },
			{ path: ['to'], issue: 'Turn them round.' },
			'Nothing fits.'
		])
	).toEqual([
		[['from', 'to'], 'Turn them round.'],
		[[], 'Nothing fits.']
	]);
});

test('a check without a reason tells none of the values', () => {
	expect(told(isRight)).toEqual([[[], 'These values do not fit together.']]);
	expect(told((all) => isRight(all) || { path: ['to'], issue: '' })).toEqual([
		[['to'], 'These values do not fit together.']
	]);
});

test('a check waits until every value that it reads is known', () => {
	const whole = Schema.makeFilter((all: typeof values) => isRight({ ...all }) || 'Too early.');
	const each = Schema.makeFilter((all: typeof values) => isRight(all) || 'Too early.');
	for (const check of [whole, each]) {
		expect(unfitIn([check], values, null, (field) => field !== 'to')).toEqual([]);
		expect(unfitIn([check], values)).toHaveLength(1);
	}
});

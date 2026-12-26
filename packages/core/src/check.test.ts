import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import { checksOf, unfitIn } from './internal.ts';

const values = { from: 9, to: 3 };
const Span = Schema.Struct({ from: Schema.Int, to: Schema.Int });
const told = (...args: Parameters<typeof Schema.makeFilter<typeof values>>) =>
	unfitIn(checksOf(Span.check(Schema.makeFilter(...args))), values).map(({ at, text }) => [
		at,
		text
	]);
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
	const checks = [
		Schema.makeFilter((all: typeof values) => isRight({ ...all }) || 'Too early.'),
		Schema.makeFilter((all: typeof values) => isRight(all) || 'Too early.'),
		Schema.makeFilter((all: typeof values) => {
			try {
				return isRight(all) || 'Too early.';
			} catch {
				return 'Enter a number.';
			}
		})
	];
	for (const check of checks) {
		const asked = checksOf(Span.check(check));
		expect(unfitIn(asked, values, null, (field) => field !== 'to')).toEqual([]);
		expect(unfitIn(asked, values)).toHaveLength(1);
	}
});

test('a check gets the fields of its schema and no others', () => {
	const sums = Schema.makeFilter(
		(all: typeof values) => Object.values(all).reduce((sum, each) => sum + each) === 12 || 'No sum.'
	);
	const asked = checksOf(Span.check(sums));
	expect(unfitIn(asked, { ...values, revision: 4 })).toEqual([]);
	expect(unfitIn(asked, { from: 9, to: 4, revision: 4 })).toHaveLength(1);
});

test('a check that names or reads what is no field keeps its text', () => {
	expect(told(() => ({ path: ['period'], issue: 'Too early.' }))).toEqual([[[], 'Too early.']]);
	const prints = Schema.makeFilter((all) => JSON.stringify(all).length < 5 || 'Too long.');
	expect(unfitIn(checksOf(Span.check(prints)), values)).toEqual([
		{ at: [], text: 'Too long.', reads: ['from', 'to'] }
	]);
});

test('a check that aborts stops the ones after it', () => {
	const Day = Schema.Struct({ day: Schema.NullOr(Schema.String) }).check(
		Schema.makeFilter(({ day }) => day !== null || 'Choose a day.', undefined, true),
		Schema.makeFilter(({ day }) => (day as string).length > 3 || 'Write the day out.')
	);
	const asked = (day: string | null, stored: string | null = '') =>
		unfitIn(checksOf(Day), { day }, { day: stored }).map(({ text }) => text);
	expect(asked(null)).toEqual(['Choose a day.']);
	expect(asked(null, null)).toEqual([]);
	expect(asked('Mon')).toEqual(['Write the day out.']);
});

test('a check that aborts on an old value leaves a change to the ones after it', () => {
	const Slot = Schema.Struct({ ...Span.fields, day: Schema.NullOr(Schema.String) }).check(
		Schema.makeFilter(({ day }) => day !== null || 'Choose a day.', undefined, true),
		Schema.makeFilter(({ day }) => (day as string).length > 3 || 'Write the day out.'),
		Schema.makeFilter(({ from, to }) => from < to || 'Too early.')
	);
	const stored = { day: null, from: 1, to: 5 };
	const changed = (record: object) =>
		unfitIn(checksOf(Slot), { ...stored, ...record }, stored).map(({ text }) => text);
	expect(changed({ to: 9 })).toEqual([]);
	expect(changed({ to: 0 })).toEqual(['Too early.']);
});

test('a part of a group that was broken before takes a change to the other part', () => {
	const group = Schema.makeFilterGroup<typeof values>([
		Schema.makeFilter(({ from }) => from < 5 || 'Too late.'),
		Schema.makeFilter(({ to }) => to > 5 || 'Too early.')
	]);
	const asked = checksOf(Span.check(group));
	const changed = (record: typeof values) => unfitIn(asked, record, values).map(({ text }) => text);
	expect(changed({ from: 9, to: 6 })).toEqual([]);
	expect(changed({ from: 9, to: 2 })).toEqual(['Too early.']);
});

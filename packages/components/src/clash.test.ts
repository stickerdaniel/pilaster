import { expect, test } from 'vitest';
import { clashChoices } from './shadcn/clash.ts';

const on = { theirs: 'theirs', mine: 'mine' };
const LONG = 'A text of more than thirty-two letters';

test.each([
	['two short values', { theirs: '300', mine: '400' }, ['Use 300', 'Keep 400']],
	['an emptied value', { theirs: '', mine: '400' }, ['Use empty', 'Keep 400']],
	['a long value', { theirs: LONG, mine: '400' }, ['Use theirs', 'Keep yours']],
	['a value of two lines', { theirs: 'a\nb', mine: 'c' }, ['Use theirs', 'Keep yours']],
	['values that read the same', { theirs: 'a.pdf', mine: 'a.pdf' }, ['Use theirs', 'Keep yours']],
	['no short value', { theirs: undefined, mine: undefined }, ['Use theirs', 'Keep yours']],
	['a list', { theirs: undefined, mine: undefined, isBoth: true }, ['Use theirs', 'Keep both']],
	['a value that they removed', { theirs: null, mine: 'Quay' }, ['Remove it', 'Keep Quay']],
	['a value that I removed', { theirs: 'Quay', mine: null }, ['Use Quay', 'Keep it removed']]
])('the buttons name %s without a doubt', (_, sides, labels) => {
	expect(clashChoices(sides, 'Keep', on).map(({ label }) => label)).toEqual(labels);
});

test('a button tells a screen reader the field too', () => {
	const [use] = clashChoices({ theirs: '300', mine: '400' }, 'Save', on, 'cost');
	expect(use).toEqual({ label: 'Use 300', name: 'Use 300 for cost', onPress: 'theirs' });
});

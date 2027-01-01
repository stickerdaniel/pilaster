import { expect, test } from 'vitest';
import { valuesIn } from './record-fields.ts';

test('a reading of a secret does not count as a change of the record', () => {
	const entry = { title: null, person: 'Ada', message: null, changes: [] };
	const values = valuesIn({
		record: { id: 'post' },
		history: [
			{ ...entry, at: 30, shown: null },
			{ ...entry, at: 20, shown: 'password' },
			{ ...entry, at: 10 },
			{ ...entry, at: 5 }
		]
	} as never);
	expect(Object.values(values)).toEqual(['post', 5, 10]);
});

test('the page shows the values of fields that a developer named created and updated', () => {
	const record = { id: 'post', created: 'in Rome', updated: 'never' };
	const history = [{ at: 5, title: null, person: 'Ada', message: null, changes: [] }];
	expect(valuesIn({ record, history } as never)).toMatchObject(record);
});

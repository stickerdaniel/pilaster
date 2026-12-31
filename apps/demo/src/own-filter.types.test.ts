import { expect, test } from 'vitest';
import { compile } from './testing/compile.ts';

const declaring = (
	filter: string,
	resource = '',
	lens = 'where: () => ({})'
) => `import * as Admin from '#repo/core';
import * as Schema from 'effect/Schema';
import { MayListBookings } from './acting.ts';
import { Records } from './records.ts';
class Loan extends Records.Aggregate('Loan', {
	schema: Schema.Struct({ id: Schema.String, item: Schema.String, due: Schema.Int, state: Admin.Choice({ out: 'Out', back: 'Back' }) }),
	right: MayListBookings
}) {}
class Shelf extends Records.Aggregate('Shelf', {
	schema: Schema.Struct({ id: Schema.String, item: Schema.String, due: Schema.Int, high: Schema.Int }),
	right: MayListBookings
}) {}
class Late extends Records.Filter('Late', { from: Loan, choices: { late: { title: 'Late', where: () => ({ state: 'out' }) } } }) {}
class Mine extends Records.Filter(${filter}) {}
class Yard extends Records.Lens('Yard', { from: Loan, ${lens} }) {}
export class Loans extends Records.Resource('Loans', { from: Loan, right: MayListBookings, title: 'item',
	filters: ['state', Mine],
	${resource}
}) {}
`;
const choices = (where: string) =>
	`'Mine', { from: Loan, choices: { mine: { title: 'Mine', where: ${where} } } }`;
const plain = choices(`({ person, now }) => ({ item: person.name, due: { lt: now } })`);
const named = (name: string) => plain.replace("'Mine'", `'${name}'`);

const metric = (choice: string) => `${declaring(plain)}
export class Overdue extends Admin.Metric('Overdue', { of: Loans, filters: { Mine: ['${choice}'] } }) {}`;
const withLens = `where: () => ({}), filters: ['state', Mine]`;

test('the types take a filter by a condition, and refuse what it lacks in words', () => {
	const found = compile({
		fits: declaring(plain, `lenses: [Yard], open: { state: ['out'] }`, withLens),
		counted: metric('mine'),
		value: declaring(choices(`() => ({ due: 'today' })`)),
		field: declaring(choices(`() => ({ colour: 'red' })`)),
		metric: metric('yours'),
		other: declaring(plain.replace('from: Loan', 'from: Shelf')),
		likeField: declaring(named('due')),
		likeAddress: declaring(named('page')),
		likeCalendar: declaring(named('day')),
		empty: declaring(`'Mine', { from: Loan, choices: {} }`),
		open: declaring(plain, `open: { Mine: ['mine'] }`),
		lens: declaring(plain, `lenses: [Yard]`, `where: () => ({}), filters: [Late]`)
	});
	const refused = [...found].filter(([, mistakes]) => mistakes.length > 0).map(([name]) => name);
	expect(refused).toEqual([...found.keys()].slice(2));
	const says = (name: string) =>
		found
			.get(name)
			?.map(({ message }) => message)
			.join();
	expect(says('likeField')).toContain(
		'The filter due of Loans is named like a field. Give it another name'
	);
	for (const name of ['likeAddress', 'likeCalendar'])
		expect(says(name)).toMatch(
			/The filter (page|day) of Loans is named like a part of the address\. Give it another name/
		);
	expect(says('empty')).toContain('The filter Mine of Loans has no choice');
	expect(says('open')).toContain(
		'Loans counts as open by Mine, a filter with a condition of its own. open takes the fields with a filter, so name the field that says it'
	);
	expect(says('lens')).toContain(
		'The lens Yard filters by Late, and Loans has no such filter. Add it to filters of Loans'
	);
}, 60_000);

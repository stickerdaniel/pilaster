import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { MayEnter, reads } from './testing/loans.ts';

const Crate = Schema.Struct({
	id: Schema.String,
	state: Schema.Literals(['draft', 'open']),
	price: Schema.Finite,
	note: Schema.String,
	paid: Schema.NullOr(Schema.Boolean)
});

const cratesWith = (options: object) => {
	const Crates = Admin.Resource('Crates', {
		schema: Crate,
		right: MayEnter,
		reads,
		title: 'id',
		filters: ['state', 'note', 'paid'],
		...options
	} as never) as unknown as Admin.AnyResource;
	Admin.Panel('CrateAdmin', { serves: { commands: [] }, resources: [Crates] } as never);
	return Crates;
};

test.each([
	[{ state: 'draft' }, undefined],
	[{ paid: false }, undefined],
	[{ paid: null }, undefined],
	[{ note: 'late' }, 'Crates waits by note, whose filter takes no single value such as "late"'],
	[{}, 'Crates names no field in waits, so every record would wait. Name at least one'],
	[{ weight: 3 }, 'Crates waits by weight, which the schema does not have'],
	[
		{ price: 3 },
		'Crates waits by price, and its query total takes the filters alone, so add price to filters'
	]
])('a resource that waits by %j starts or says why not', (waits, refusal) => {
	const start = () => cratesWith({ waits });
	if (refusal === undefined) expect(start).not.toThrow();
	else expect(start).toThrow(refusal);
});

test('a number is for a person who may list the records and see the field it counts by', () => {
	const access = { state: { hidden: ({ person }: { person: string }) => person === 'cy' } };
	const crates = cratesWith({ waits: { state: 'draft' }, access });
	const tells = (person: string, holds = true) =>
		Admin.tellsWaiting(crates, { person, holds: () => holds, now: 0 });
	expect([tells('ada'), tells('ada', false), tells('cy')]).toEqual([true, false, false]);
	const without = cratesWith({});
	expect(Admin.tellsWaiting(without, { person: 'ada', holds: () => true, now: 0 })).toBe(false);
});

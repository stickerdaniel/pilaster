import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const Crate = Schema.Struct({ id: Schema.String, name: Schema.String });

const creating = (input: Schema.Struct.Fields) =>
	Admin.Action('Pack', { command: command('PackCrate', input), right: MayEnter, title: 'Pack' });

const cratesWith = (options: object) =>
	Admin.Resource('Crates', {
		schema: Crate,
		right: MayEnter,
		reads,
		title: 'name',
		copies: true,
		...options
	});

test('an action of your own copies when one input is named like a field', () => {
	const create = creating({ name: Schema.String, reason: Schema.String });
	expect(cratesWith({ create }).copies).toBe(true);
});

test.each([
	['no create action', {}],
	['a create action with other inputs', { create: creating({ reason: Schema.String }) }]
])('copies with %s stop the admin at the start with one sentence', (_, options) => {
	expect(() => cratesWith(options)).toThrow(
		'Crates has copies, and no input of create is named like a field of the record. Name one like its field, or leave copies out'
	);
});

test('an action named like the copy stops the admin at the start', () => {
	const create = creating({ name: Schema.String });
	const Duplicate = Admin.Action('Duplicate', {
		command: command('DuplicateCrate', { name: Schema.String }),
		right: MayEnter,
		title: 'Print twice'
	});
	expect(() => cratesWith({ create, actions: [Duplicate] })).toThrow(
		'Two actions are named Duplicate'
	);
	expect(() => cratesWith({ create, actions: [Duplicate], copies: false })).not.toThrow();
});

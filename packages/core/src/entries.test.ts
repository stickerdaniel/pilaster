import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const Crate = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	labels: Admin.Entries({ most: 3 })
});
const { labels } = Crate.fields;

const pairs = (...texts: readonly string[]) =>
	texts.map((text) => {
		const [key = '', value = ''] = text.split('=');
		return { key, value };
	});

const Change = Admin.Action('Change', {
	command: command('ChangeCrate', {
		crateId: Schema.String,
		changes: Schema.Struct(Admin.changesOf({ labels }))
	}),
	right: MayEnter,
	on: Crate,
	title: 'Change crate',
	given: { crateId: 'id' }
});

const panelOf = (fields: Schema.Struct.Fields, options: object = {}) => {
	const schema = Schema.Struct({ ...Crate.fields, ...fields }) as unknown as typeof Crate;
	const Crates = Admin.Resource('Crates', {
		schema,
		right: MayEnter,
		reads,
		title: 'name',
		...options
	});
	return Admin.Panel('Crates', { serves: { commands: [] }, resources: [Crates] });
};

test('a record from before the list existed has no entries', () => {
	expect(Schema.decodeUnknownSync(Crate)({ id: '1', name: 'Blue' }).labels).toEqual([]);
});

test.each([
	['a key twice', pairs('color=red', 'color=blue'), 'Enter each key only once.'],
	['no key', pairs('=red'), 'Enter a key.'],
	['no value', pairs('color='), 'Enter a value.'],
	[
		'a space around a key',
		pairs(' color=red'),
		'Enter a key without spaces at its beginning and its end.'
	],
	['one too many', pairs('a=1', 'b=2', 'c=3', 'd=4'), 'This list holds at most 3 entries.']
])('a list with %s is refused with one sentence', (_, list, text) => {
	const read = Schema.decodeUnknownResult(Crate)({ id: '1', name: 'Blue', labels: list });
	expect(Result.isFailure(read) && String(read.failure)).toContain(text);
});

test('a form sends what changed, and nothing of the rest', () => {
	const stored = pairs('color=red', 'size=L', 'owner=Ada');
	const typed = { labels: pairs('color=blue', 'owner=Ada', 'made=2026') };
	const sent = Admin.inputOf(Change, {
		record: { id: '1', name: 'Blue', labels: stored },
		typed,
		newId: 'n1'
	});
	expect(Result.getOrThrow(sent)).toEqual({
		crateId: '1',
		changes: {
			labels: {
				set: pairs('color=blue', 'made=2026'),
				removed: ['size'],
				order: ['color', 'owner', 'made']
			}
		}
	});
});

test.each([
	['two keys', pairs('a=1', 'b=9'), pairs('a=8', 'b=2'), pairs('a=8', 'b=9')],
	['a new key each', pairs('a=1', 'b=2', 'c=3'), pairs('a=1', 'b=2', 'd=4'), undefined],
	['a removed key and another value', pairs('b=2'), pairs('a=1', 'b=5'), pairs('b=5')]
])('two changes of %s both stay', (_, theirs, mine, both) => {
	const before = pairs('a=1', 'b=2');
	const merged = Admin.mergedEntries(theirs, Admin.entriesChange(before, mine));
	expect(merged.toSorted((x, y) => (x.key < y.key ? -1 : 1))).toEqual(
		both ?? pairs('a=1', 'b=2', 'c=3', 'd=4')
	);
});

test('each key is a place of its own, with dots and percent signs too', () => {
	const differences = Admin.differencesIn(
		Crate.fields,
		{ labels: pairs('a.b=1', '50%=2') },
		{ labels: pairs('a.b=3', '50%=2', '100%.=4') }
	);
	expect(differences.map(({ path, before, after }) => [path, before, after])).toEqual([
		['labels.a%2Eb', '1', '3'],
		['labels.100%25%2E', undefined, '4']
	]);
	expect(differences.map(({ path }) => Admin.partAt(path))).toEqual(['a.b', '100%.']);
});

test.each([
	[
		'more entries than a record takes',
		() => Admin.Entries({ most: 201 }),
		'A field holds 1 to 200 entries, and most: 201 is none of them'
	],
	[
		'a list that may be null',
		() => panelOf({ labels: Schema.NullOr(labels) }),
		'The field labels of Crates holds keys and values or none at all. An empty list has none, so leave Schema.NullOr out'
	],
	[
		'a list as the title',
		() => panelOf({}, { title: 'labels' }),
		'Crates names or sorts its records by labels, and this field holds several texts. Use another field for the title and the sorts'
	],
	[
		'a list in a part',
		() =>
			Admin.Parts(Schema.Struct({ id: Schema.String, name: Schema.String, labels }), {
				title: 'name'
			}),
		'holds keys and values'
	]
])('%s stops the admin at the start with one sentence', (_, start, mistake) => {
	expect(start).toThrow(mistake);
});

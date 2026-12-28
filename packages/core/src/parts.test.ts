import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter } from './testing/loans.ts';

const Size = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	required: Schema.Boolean
});
type Size = typeof Size.Type;

const size = (id: string): Size => ({ id, name: id, required: false });
const fields = { sizes: Admin.Parts(Size, { title: 'name', most: 200 }) };

const stored = Schema.Struct({ sizes: fields.sizes });
const change = Schema.toType(Schema.Struct(Admin.changesOf(fields)));
const accepts = (schema: unknown, value: unknown) =>
	Schema.decodeUnknownExit(schema as Schema.Codec<unknown>)(value)._tag === 'Success';
const nothing = { added: [], changed: {}, removed: [], order: [], moved: false };

describe('what a list of parts takes', () => {
	test('a record from before the list reads as one without parts', () => {
		expect(Schema.decodeUnknownSync(stored)({})).toEqual({ sizes: [] });
	});

	test.each(['', '__proto__', 'constructor', 'toString'])(
		'a part with the id %j is refused in each place',
		(id) => {
			const named = JSON.parse(`{ ${JSON.stringify(id)}: { "name": "x" } }`) as object;
			expect(accepts(stored, { sizes: [size(id)] })).toBe(false);
			expect(accepts(change, { sizes: { ...nothing, added: [size(id)] } })).toBe(false);
			expect(accepts(change, { sizes: { ...nothing, changed: named } })).toBe(false);
			expect(accepts(change, { sizes: nothing })).toBe(true);
		}
	);

	test('an id that is there twice is refused', () => {
		const twice = [size('m'), size('m')];
		expect(accepts(stored, { sizes: twice })).toBe(false);
		expect(accepts(change, { sizes: { ...nothing, added: twice } })).toBe(false);
		expect(accepts(change, { sizes: { ...nothing, order: ['m', 'm'] } })).toBe(false);
	});

	test('a change takes 200 parts and refuses 201', () => {
		const many = Array.from({ length: 201 }, (_, index) => size(`q${index}`));
		const named = Object.fromEntries(many.map(({ id }) => [id, { name: 'x' }]));
		const order = many.map(({ id }) => id);
		for (const tooMany of [{ added: many }, { changed: named }, { removed: order }, { order }])
			expect(accepts(change, { sizes: { ...nothing, ...tooMany } })).toBe(false);
		expect(accepts(change, { sizes: { ...nothing, added: many.slice(1) } })).toBe(true);
	});

	test('a change of a field that the part does not have, or of its id, is refused', () => {
		for (const values of [{ color: 'red' }, { id: 'other' }, { name: 5 }])
			expect(accepts(change, { sizes: { ...nothing, changed: { m: values } } })).toBe(false);
		expect(accepts(change, { sizes: { ...nothing, changed: { m: { name: 'M' } } } })).toBe(true);
	});

	test('a list that grew before its limit fell still reads', () => {
		const kept = Admin.storedIn({ sizes: Admin.Parts(Size, { title: 'name', most: 1 }) });
		expect(accepts(Schema.Struct(kept), { sizes: [size('s'), size('m')] })).toBe(true);
		expect(accepts(Schema.Struct(kept), { sizes: [size('s'), size('s')] })).toBe(false);
	});
});

describe('a field that comes to a part later', () => {
	const read = (more: Schema.Struct.Fields): unknown => {
		const part = Schema.Struct({ id: Schema.String, name: Schema.String, ...more });
		const sizes = Admin.Parts(part as unknown as typeof Size, { title: 'name' });
		return Schema.decodeUnknownSync(Schema.Struct({ sizes }))({ sizes: [{ id: 'm', name: 'M' }] });
	};

	test('an old part has no value where the field may be empty', () => {
		const more = {
			weight: Schema.NullOr(Schema.Int),
			note: Schema.String,
			tags: Admin.Tags({ most: 3 }),
			colour: Admin.Languages({ en: 'English', de: 'German' }).text(Schema.String)
		};
		expect(read(more)).toEqual({
			sizes: [{ id: 'm', name: 'M', weight: null, note: '', tags: [], colour: { en: '', de: '' } }]
		});
	});

	test('a default of the field counts, and a field without one says what to do', () => {
		const weight = Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(7)));
		expect(read({ weight })).toEqual({ sizes: [{ id: 'm', name: 'M', weight: 7 }] });
		expect(() => read({ weight: Schema.Int })).toThrow(
			'This part has no weight. When the field came later than the part, give it a first value with Schema.withDecodingDefaultKey'
		);
	});
});

describe('a list of parts that nobody can keep', () => {
	class Other extends Schema.Class<Other>('Other')({ id: Schema.String }) {}
	const partWith = (more: Schema.Struct.Fields) =>
		Schema.Struct({ id: Schema.String, name: Schema.String, ...more }) as typeof Size;

	test.each([
		['parts', { rows: fields.sizes }, 'The field rows of a part holds parts'],
		[
			'references',
			{ others: Schema.Array(Schema.String.pipe(Admin.refersTo(() => Other))) },
			'The field others of a part holds a list of references'
		],
		[
			'a struct',
			{ box: Schema.Struct({ a: Schema.Int }) },
			'The field box of a part holds something'
		],
		[
			'a field that may lack',
			{ note: Schema.optionalKey(Schema.String) },
			'The field note of a part may be left out'
		]
	])('%s in a part stops the start', (_, more, sentence) => {
		expect(() => Admin.Parts(partWith(more), { title: 'name' })).toThrow(sentence);
	});

	test('a part without an id, an unknown title and a limit above 200 stop the start', () => {
		const bare = Schema.Struct({ name: Schema.String }) as unknown as typeof Size;
		expect(() => Admin.Parts(bare, { title: 'name' })).toThrow('needs the field id');
		expect(() => Admin.Parts(Size, { title: 'label' as 'name' })).toThrow(
			'The title label is no field of the part. It has id, name, required'
		);
		for (const most of [0, 201, 1.5])
			expect(() => Admin.Parts(Size, { title: 'name', most })).toThrow('1 to 200 parts');
	});
});

describe('the check of a part and of its record', () => {
	const Priced = Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		price: Schema.Int,
		cost: Schema.Int
	}).check(
		Schema.makeFilter(({ price, cost }) =>
			price < cost ? { path: ['price'], issue: 'Ask at least the cost.' } : undefined
		)
	);
	const Product = Schema.Struct({
		id: Schema.String,
		sizes: Admin.Parts(Priced, { title: 'name' })
	}).check(
		Schema.makeFilter(({ sizes }) => {
			const index = sizes.findIndex(({ price }) => price > 100);
			return index < 0
				? undefined
				: { path: ['sizes', index, 'price'], issue: 'No size costs more than 100.' };
		})
	);
	const priced = (id: string, price: number, cost: number) => ({ id, name: id, price, cost });
	const checks = Admin.checksOf(Product);

	test('a check names the part it is about, and an id with a dot stays one step', () => {
		const record = {
			id: 'p',
			sizes: [priced('s', 5, 1), priced('x.l', 5, 9), priced('m', 101, 1)]
		};
		expect(Admin.unfitIn(checks, record).map(({ at, text }) => [at, text])).toEqual([
			[['sizes.m.price'], 'No size costs more than 100.'],
			[['sizes.x%2El.price'], 'Ask at least the cost.']
		]);
	});

	test('an old part that no longer fits stops nobody who changes another part', () => {
		const old = { id: 'p', sizes: [priced('s', 1, 9), priced('m', 5, 1)] };
		const other = { id: 'p', sizes: [priced('s', 1, 9), priced('m', 6, 1)] };
		const same = { id: 'p', sizes: [priced('s', 2, 9), priced('m', 5, 1)] };
		expect(Admin.unfitIn(checks, other, old)).toEqual([]);
		expect(Admin.unfitIn(checks, same, old)).toHaveLength(1);
	});
});

describe('an input of a part that the server refuses', () => {
	const Named = Schema.Struct({ ...Size.fields, name: Schema.String.check(Schema.isNonEmpty()) });
	const taken = { sizes: Admin.Parts(Named, { title: 'name', most: 200 }) };
	const Shelf = Schema.Struct({ id: Schema.String, sizes: fields.sizes });
	const Add = Admin.Action('Add', {
		command: command('AddShelf', taken),
		right: MayEnter,
		title: 'Add'
	});
	const Change = Admin.Action('Change', {
		command: command('ChangeShelf', {
			id: Schema.String,
			changes: Schema.Struct(Admin.changesOf(taken))
		}),
		right: MayEnter,
		on: Shelf,
		title: 'Change',
		given: { id: 'id' }
	});
	const refusedIn = (action: Admin.AnyAction, typed: object, record: object | null) => {
		const input = Admin.inputOf(action, { record, typed, newId: 'n' } as never);
		return Result.isSuccess(input)
			? []
			: Admin.refusedInputs(action, input.failure, typed, record).map(({ input }) => input);
	};
	const unnamed = (id: string) => ({ ...size(id), name: '' });
	const record = { id: 's', sizes: [size('a'), size('b.c')] };

	test('is named with the id of its part, in a new record and in a stored one', () => {
		expect(refusedIn(Add, { sizes: [size('a'), unnamed('b')] }, null)).toEqual(['sizes.b.name']);
		expect(refusedIn(Change, { sizes: [size('a'), unnamed('b.c')] }, record)).toEqual([
			'sizes.b%2Ec.name'
		]);
		expect(refusedIn(Change, { sizes: [...record.sizes, unnamed('n')] }, record)).toEqual([
			'sizes.n.name'
		]);
	});

	test('names the list when the list itself is refused', () => {
		const many = Array.from({ length: 201 }, (_, index) => size(`n${index}`));
		expect(refusedIn(Change, { sizes: [...record.sizes, ...many] }, record)).toEqual(['sizes']);
	});

	test('a form asks for the parts of a new record', () => {
		expect(Admin.inputsOf(Add, Shelf).map(({ id }) => id)).toEqual(['sizes']);
	});
});

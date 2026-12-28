import * as Effect from 'effect/Effect';
import * as Equal from 'effect/Equal';
import * as Schema from 'effect/Schema';
import { describe, expect, test } from 'vitest';
import * as Admin from './internal.ts';

const Size = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	required: Schema.Boolean
});
type Size = typeof Size.Type;
type Sizes = readonly Size[];

const LIST = 'sizes';
const fields = { sizes: Admin.Parts(Size, { title: 'name', most: 200 }) };

interface Touch {
	readonly field: string;
	readonly by: string;
	readonly revision: number;
}
interface Held {
	readonly sizes: Sizes;
	readonly touched: readonly Touch[];
	readonly revision: number;
}

const start = (sizes: Sizes): Held => ({ sizes, touched: [], revision: 1 });

const save = (held: Held, by: string, seen: Held, wanted: Sizes, anyway = false) => {
	const changes = { sizes: Admin.partsChange(seen.sizes, wanted) };
	const stored = { sizes: held.sizes };
	const edited = Admin.mergedInto(fields, stored, changes) as { readonly sizes: Sizes };
	const since = anyway ? held.revision : seen.revision;
	const { touched } = held;
	const conflicts = Admin.touchedMeanwhile(fields, { stored, edited, changes, touched, since });
	if (conflicts.length > 0) return { held, conflicts };
	const revision = held.revision + 1;
	const latest = Admin.differencesIn(fields, stored, edited).map(({ path }) => ({
		field: path,
		by,
		revision
	}));
	const fresh = latest.map(({ field }) => field);
	const kept = Admin.remembered(fields, edited, [
		...touched.filter(({ field }) => !fresh.includes(field)),
		...latest
	]);
	return { held: { sizes: edited.sizes, touched: kept, revision }, conflicts };
};

const size = (id: string, name = id, required = false) => ({ id, name, required });
const three = start([size('s'), size('m'), size('l')]);
const [s, m, l] = three.sizes as readonly [Size, Size, Size];
const ids = ({ sizes }: Held) => sizes.map(({ id }) => id).join(' ');
const at = (held: Held, id: string) => held.sizes.find((part) => part.id === id);

describe('two people change the parts of one record', () => {
	test('a change of different fields of one part keeps both', () => {
		const ada = save(three, 'Ada', three, [s, { ...m, name: 'Medium' }, l]);
		const bo = save(ada.held, 'Bo', three, [s, { ...m, required: true }, l]);
		expect(bo.conflicts).toEqual([]);
		expect(at(bo.held, 'm')).toEqual({ id: 'm', name: 'Medium', required: true });
	});

	test('a change of one field of one part asks the second person at this field', () => {
		const ada = save(three, 'Ada', three, [s, { ...m, name: 'Medium' }, l]);
		const bo = save(ada.held, 'Bo', three, [s, { ...m, name: 'Middle' }, l]);
		expect(bo.conflicts).toEqual([{ field: 'sizes.m.name', by: 'Ada', revision: 2 }]);
		expect(at(bo.held, 'm')).toMatchObject({ name: 'Medium' });
		const same = save(ada.held, 'Bo', three, [s, { ...m, name: 'Medium' }, l]);
		expect(same.conflicts).toEqual([]);
	});

	test('a new part stays beside its neighbour when the other person sorts', () => {
		const sorted = save(three, 'Ada', three, [l, s, m]);
		const added = save(three, 'Bo', three, [s, size('new'), m, l]);
		const second = [
			save(sorted.held, 'Bo', three, [s, size('new'), m, l]),
			save(added.held, 'Ada', three, [l, s, m])
		];
		expect(second.map(({ conflicts }) => conflicts)).toEqual([[], []]);
		expect(second.map(({ held }) => ids(held))).toEqual(['l s new m', 'l s new m']);
	});

	test('two orders ask the second person about the order', () => {
		const ada = save(three, 'Ada', three, [l, s, m]);
		const wanted = [m, s, l];
		const bo = save(ada.held, 'Bo', three, wanted);
		expect(bo.conflicts).toEqual([{ field: LIST, by: 'Ada', revision: 2 }]);
		expect(ids(save(ada.held, 'Bo', three, wanted, true).held)).toBe('m s l');
		expect(save(ada.held, 'Bo', three, [l, s, m]).conflicts).toEqual([]);
	});

	test('a part that one removes and the other changes asks the second person', () => {
		const gone = save(three, 'Ada', three, [s, l]);
		expect(save(gone.held, 'Bo', three, [s, { ...m, name: 'Middle' }, l]).conflicts).toEqual([
			{ field: 'sizes.m', by: 'Ada', revision: 2 }
		]);
		const changed = save(three, 'Bo', three, [s, { ...m, name: 'Middle' }, l]);
		expect(save(changed.held, 'Ada', three, [s, l]).conflicts).toEqual([
			{ field: 'sizes.m.name', by: 'Bo', revision: 2 }
		]);
		expect(save(gone.held, 'Bo', three, [s, l]).conflicts).toEqual([]);
	});

	test('a part that comes back asks the sender when somebody worked on it', () => {
		const gone = save(three, 'Ada', three, [s, l]).held;
		const back = save(gone, 'Bo', gone, [s, m, l]).held;
		expect(save(back, 'Ada', gone, three.sizes).conflicts).toEqual([]);
		const worked = save(back, 'Bo', back, [s, { ...m, name: 'Middle' }, l]).held;
		expect(save(worked, 'Ada', gone, three.sizes).conflicts).toEqual([
			{ field: 'sizes.m', by: 'Bo', revision: 3 },
			{ field: 'sizes.m.name', by: 'Bo', revision: 4 }
		]);
		expect(at(save(worked, 'Ada', gone, three.sizes, true).held, 'm')).toEqual(m);
	});

	test('a change of a part that went and came back since asks at the part', () => {
		const gone = save(three, 'Bo', three, [s, l]).held;
		const back = save(gone, 'Bo', gone, [s, { ...m, name: 'Middle' }, l]).held;
		expect(save(back, 'Ada', three, [s, { ...m, name: 'Medium' }, l]).conflicts).toEqual([
			{ field: 'sizes.m', by: 'Bo', revision: 3 }
		]);
	});

	test('a save that is sent again after a lost answer meets no conflict', () => {
		const wanted = [{ ...s, name: 'Small' }, m, l, size('new')];
		const first = save(three, 'Ada', three, wanted).held;
		const again = save(first, 'Ada', three, [
			{ ...s, name: 'Small' },
			{ ...m, name: 'Medium' },
			l,
			size('new')
		]);
		expect(again.conflicts).toEqual([]);
		expect(at(again.held, 'm')).toMatchObject({ name: 'Medium' });
	});

	test('a part whose order nobody sent is still added', () => {
		const change = { ...Admin.partsChange(three.sizes, three.sizes), added: [size('new')] };
		expect(Admin.mergedInto(fields, { sizes: three.sizes }, { sizes: change })).toEqual({
			sizes: [s, m, l, size('new')]
		});
	});
});

const randomOf = (seed: number) => {
	let state = seed;
	return (below: number) => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return Math.floor((state / 2 ** 32) * below);
	};
};

const edited = (sizes: Sizes, below: (count: number) => number, name: string): Sizes => {
	const next = [...sizes];
	for (let step = 0; step <= below(4); step += 1) {
		const index = below(next.length + 1);
		const held = next[index];
		const kind = below(5);
		if (kind === 0) next.splice(index, 0, size(`${name}${step}`));
		else if (held && kind === 1) next.splice(index, 1);
		else if (held && kind === 2) next.splice(below(next.length), 0, ...next.splice(index, 1));
		else if (held && kind === 3) next[index] = { ...held, name: `${name} ${step}` };
		else if (held) next[index] = { ...held, required: !held.required };
	}
	return next;
};

const lostOf = (held: Held, seen: Sizes, wanted: Sizes): readonly string[] => {
	const { added, changed, removed, order, moved } = Admin.partsChange(seen, wanted);
	const kept = order.filter((id) => at(held, id));
	const shown = held.sizes.map(({ id }) => id).filter((id) => kept.includes(id));
	return [
		...added.filter((part) => !Equal.equals(at(held, part.id), part)).map(({ id }) => id),
		...Object.entries(changed)
			.filter(([id, values]) => {
				const part = at(held, id);
				return !part || !Equal.equals({ ...part, ...values }, part);
			})
			.map(([id]) => id),
		...removed.filter((id) => at(held, id)),
		...(moved && !Equal.equals(shown, kept) ? ['order'] : [])
	];
};

const PAIRS = 3_000;

describe(`${PAIRS} random pairs`, () => {
	test('two edits at once lose nothing without a word', () => {
		const asked: number[] = [];
		const lost: unknown[] = [];
		for (let seed = 1; seed <= PAIRS; seed += 1) {
			const below = randomOf(seed);
			const first = edited(three.sizes, below, 'a');
			const second = edited(three.sizes, below, 'b');
			const { held } = save(three, 'Ada', three, first);
			const answer = save(held, 'Bo', three, second);
			const { conflicts } = answer;
			if (conflicts.length > 0) {
				asked.push(seed);
				if (!conflicts.every((each) => 'by' in each && each.by === 'Ada')) lost.push(seed);
				continue;
			}
			const own = lostOf(answer.held, three.sizes, second);
			const others = lostOf(answer.held, three.sizes, first);
			const twice = answer.held.sizes.length - new Set(ids(answer.held).split(' ')).size;
			const isWhole = answer.held.sizes.length === 0 || twice === 0;
			if (own.length + others.length > 0 || !isWhole) lost.push({ seed, own, others });
		}
		console.log(`${PAIRS - asked.length} pairs saved, ${asked.length} asked the second person`);
		expect(lost).toEqual([]);
		expect(Math.min(asked.length, PAIRS - asked.length)).toBeGreaterThan(PAIRS / 20);
	});

	test('a save that is taken back loses nothing of a person who worked in between', () => {
		const asked: number[] = [];
		const lost: unknown[] = [];
		for (let seed = 1; seed <= PAIRS; seed += 1) {
			const below = randomOf(seed);
			const ada = save(three, 'Ada', three, edited(three.sizes, below, 'a')).held;
			const seen = below(2) === 0 ? three : ada;
			const wanted = edited(seen.sizes, below, 'b');
			const first = save(ada, 'Bo', seen, wanted);
			const missing = wanted.filter(({ id }) => at(three, id) && !at(ada, id));
			const { held } =
				first.conflicts.length > 0 ? save(ada, 'Bo', ada, [...ada.sizes, ...missing]) : first;
			const answer = save(held, 'Ada', ada, three.sizes);
			if (answer.conflicts.length > 0) {
				asked.push(seed);
				continue;
			}
			const { added, changed } = Admin.partsChange(ada.sizes, held.sizes);
			const isKept =
				added.every((part) => Equal.equals(at(answer.held, part.id), part)) &&
				Object.entries(changed).every(([id, values]) => {
					const part = at(answer.held, id);
					return part && Equal.equals({ ...part, ...values }, part);
				});
			if (!isKept) lost.push(seed);
		}
		console.log(`${PAIRS - asked.length} saves taken back, ${asked.length} asked Ada`);
		expect(lost).toEqual([]);
		expect(Math.min(asked.length, PAIRS - asked.length)).toBeGreaterThan(PAIRS / 20);
	});
});

test('the memory of who changed what stays small over 1,000 saves', () => {
	const below = randomOf(7);
	let held = start(Array.from({ length: 25 }, (_, index) => size(`q${index}`)));
	for (let round = 0; round < 1_000; round += 1) {
		const wanted = edited(held.sizes, below, `r${round}n`).slice(0, 25);
		held = save(held, 'Ada', held, wanted.length < 5 ? held.sizes : wanted).held;
	}
	console.log(`${held.touched.length} touches, ${JSON.stringify(held.touched).length} bytes`);
	expect(held.touched.length).toBeGreaterThan(100);
	expect(held.touched.length).toBeLessThanOrEqual(1 + 25 * 3 + 100);
});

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

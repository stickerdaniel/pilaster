import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';

const Filled = Schema.String.check(Schema.isNonEmpty({ message: 'Enter a text.' }));
const Short = Schema.String.check(Schema.isMaxLength(5, { message: 'Shorten this.' }));
const Other = Schema.Struct({ id: Schema.String, name: Schema.String });
const Size = Schema.Struct({ id: Schema.String, name: Filled, code: Short });
const { text } = Admin.Languages({ en: 'English', de: 'German' });
const Product = Schema.Struct({
	id: Schema.String,
	name: Filled,
	stock: Schema.Int,
	page: Schema.NullOr(Admin.Url()),
	title: text(Short),
	sizes: Admin.Parts(Size, { title: 'name', most: 2 }),
	facts: Admin.Entries({ most: 2 }),
	tags: Admin.Tags({ most: 2 }),
	otherIds: Schema.Array(Short.pipe(Admin.refersTo(() => Other))).check(
		Schema.makeFilter((ids) => !ids.includes('never') || 'Leave never out.')
	)
});
type Product = typeof Product.Type;

const old: Product = {
	id: 'p',
	name: '',
	stock: 1.5,
	page: 'nowhere',
	title: { en: 'Too long', de: 'kurz' },
	sizes: [
		{ id: 's', name: '', code: 'S' },
		{ id: 'm', name: 'M', code: 'too long' }
	],
	facts: [{ key: ' Colour', value: '' }],
	tags: ['', 'a', 'b'],
	otherIds: ['never', 'too long']
};

const told = (changes: Partial<Product>, stored: Product | null = old) =>
	Admin.misfitsIn(Product.fields, { ...old, ...changes }, stored).map(({ at, text }) => [
		at.join(),
		text
	]);

test('a stored value that breaks each check of today is told nowhere', () => {
	expect(told({})).toEqual([]);
	expect(told({ name: 'Lamp', stock: 2, page: null })).toEqual([]);
});

test('a changed value has to fit the check of its field', () => {
	expect(told({ name: '', stock: 2.5 }, { ...old, name: 'Lamp' })).toEqual([
		['name', 'Enter a text.'],
		['stock', 'Enter a whole number.']
	]);
	expect(told({ page: 'elsewhere' })).toEqual([['page', expect.stringContaining('address')]]);
	expect(told({ title: { en: 'Too long', de: 'zu lang' } })).toEqual([
		['title.de', 'Shorten this.']
	]);
});

test('a field with texts of its own has to fit as a whole too', () => {
	const Store = Schema.Struct({
		place: Schema.NullOr(Admin.Address()).check(
			Schema.makeFilter(
				(place) => place?.country !== 'DE' || place.postalCode !== '' || 'Add a postal code.'
			)
		),
		title: text(Schema.String).check(
			Schema.makeFilter(({ en, de }) => en !== '' || de === '' || 'Start with English.')
		)
	});
	const place = { street: 'Quay 1', line2: '', postalCode: '', city: 'Kiel', country: 'DE' };
	const stored = { place, title: { en: '', de: 'Hafen' } };
	const told = (changes: Partial<typeof stored>, former: object = stored) =>
		Admin.misfitsIn(Store.fields, { ...stored, ...changes }, { ...stored, ...former }).map(
			({ at, text }) => [at.join(), text]
		);
	expect(told({})).toEqual([]);
	expect(told({}, { place: null })).toEqual([['place', 'Add a postal code.']]);
	expect(told({ place: { ...place, street: 'Quay 2' } })).toEqual([
		['place', 'Add a postal code.']
	]);
	expect(told({ place: { ...place, postalCode: '24103' } })).toEqual([]);
	expect(told({}, { title: { en: 'Port', de: 'Hafen' } })).toEqual([
		['title', 'Start with English.']
	]);
});

test('of a list only the entry that changes has to fit', () => {
	const [s, m] = old.sizes as [Product['sizes'][number], Product['sizes'][number]];
	expect(told({ sizes: [{ ...s, code: 'XS' }, m] })).toEqual([]);
	expect(told({ sizes: [s, { ...m, name: '' }] })).toEqual([['sizes.m.name', 'Enter a text.']]);
	expect(told({ sizes: [s, m, { id: 'l', name: '', code: 'L' }] })).toEqual([
		['sizes.l.name', 'Enter a text.'],
		['sizes', 'This list holds at most 2 entries.']
	]);
	expect(told({ facts: [...old.facts, { key: 'Size', value: 'L' }] })).toEqual([]);
	expect(told({ facts: [...old.facts, { key: 'Size', value: '' }] })).toEqual([
		['facts.Size', 'Enter a value.']
	]);
	expect(told({ otherIds: [...old.otherIds, 'new'] })).toEqual([]);
	expect(told({ otherIds: [...old.otherIds, 'far too long'] })).toEqual([
		['otherIds', 'Shorten this.']
	]);
	expect(told({ otherIds: ['never'] }, { ...old, otherIds: [] })).toEqual([
		['otherIds', 'Leave never out.']
	]);
});

test('a list that a save sends as a whole has to fit as a whole', () => {
	expect(told({ tags: ['', 'a'] })).toEqual([['tags', 'Enter a tag that is not empty.']]);
	expect(told({ tags: ['a', 'b'] })).toEqual([]);
});

test('a new record has to fit in each field', () => {
	const fields = told({}, null).map(([field]) => field);
	expect([...new Set(fields)]).toEqual([
		'name',
		'stock',
		'page',
		'title.en',
		'sizes.s.name',
		'sizes.m.code',
		'facts. Colour',
		'tags',
		'otherIds'
	]);
});

test('a check of the whole record that breaks over an old value is left out', () => {
	const Trip = Schema.Struct({ id: Schema.String, page: Admin.Url(), host: Schema.String }).check(
		Schema.makeFilter(({ page, host }) => new URL(page).host === host || 'This is another host.')
	);
	const stored = { id: 't', page: 'nowhere', host: 'a.example' };
	const checks = Admin.checksOf(Trip);
	const asked = (record: typeof stored) =>
		Admin.unfitIn(checks, record, stored).map(({ text }) => text);
	expect(asked({ ...stored, host: 'b.example' })).toEqual([]);
	expect(asked({ ...stored, page: 'https://c.example', host: 'b.example' })).toEqual([
		'This is another host.'
	]);
	const loose = { ...checks, fields: { ...checks.fields, page: Schema.String } };
	expect(() => Admin.unfitIn(loose, { ...stored, host: 'b' }, stored)).toThrow();
});

test('a check that breaks over an old part is left out, of the part, the list and the record', () => {
	const startsWithX = ({ code }: { readonly code: string }) =>
		(code[0] as string).toUpperCase() === 'X';
	const Line = Schema.Struct({ id: Schema.String, code: Filled, pieces: Schema.Int }).check(
		Schema.makeFilter((line) => !startsWithX(line) || line.pieces < 10 || 'Order at most 9 of X.')
	);
	const Order = Schema.Struct({
		id: Schema.String,
		lines: Admin.Parts(Line, { title: 'code' }).check(
			Schema.makeFilter((lines) => lines.length < 4 || 'Order at most 3 lines.'),
			Schema.makeFilter((lines) => lines.filter(startsWithX).length < 2 || 'Order X on one line.'),
			Schema.makeFilter((lines) => lines.at(-1)?.code !== 'End' || 'End is no product.')
		)
	}).check(
		Schema.makeFilter(({ lines }) => !lines.every(startsWithX) || 'Order more than X alone.')
	);
	type Line = typeof Line.Type;
	const checks = Admin.checksOf(Order);
	const asked = (lines: readonly Line[], stored: readonly Line[]) => {
		const [record, former] = [lines, stored].map((lines) => ({ id: 'o', lines }));
		return [
			...Admin.misfitsIn(Order.fields, record ?? {}, former),
			...Admin.unfitIn(checks, record ?? {}, former)
		].map(({ text }) => text);
	};
	const [empty, b] = [
		{ id: 'a', code: '', pieces: 1 },
		{ id: 'b', code: 'B', pieces: 1 }
	];
	expect(asked([empty, { ...b, pieces: 2 }], [empty, b])).toEqual([]);
	expect(asked([empty, { ...b, code: 'X', pieces: 10 }], [empty, b])).toEqual([
		'Order at most 9 of X.'
	]);
	const more = ['c', 'd'].map((id) => ({ ...b, id }));
	expect(asked([empty, b, ...more], [empty, b])).toEqual(['Order at most 3 lines.']);
	expect(asked([empty, { ...b, code: 'End' }], [empty, b])).toEqual(['End is no product.']);
	expect(asked([{ ...b, code: 'X' }], [b])).toEqual(['Order more than X alone.']);
	expect(
		asked(
			[
				{ ...empty, code: 'X' },
				{ ...b, code: 'x' },
				{ ...b, id: 'c' }
			],
			[empty, b]
		)
	).toEqual(['Order X on one line.']);
});

test('a check over a field is left out when another check of this field breaks too', () => {
	const notX = Schema.makeFilter(
		(code: string) => (code[0] as string).toUpperCase() !== 'X' || 'X is taken.'
	);
	const Crate = Schema.Struct({
		id: Schema.String,
		name: Schema.String,
		code: Filled.check(notX)
	}).check(
		Schema.makeFilter(
			({ name, code }) => (code[0] as string).toUpperCase() !== 'Y' || name !== '' || 'Name Y.'
		)
	);
	const stored = { id: 'c', name: 'Crate', code: '' };
	const asked = (record: typeof stored) =>
		Admin.unfitIn(Admin.checksOf(Crate), record, stored).map(({ text }) => text);
	expect(asked({ ...stored, name: 'Box' })).toEqual([]);
	expect(asked({ ...stored, name: '', code: 'y' })).toEqual(['Name Y.']);
});

test('a check that breaks over the old list judges the new one', () => {
	const Route = Schema.Struct({
		stops: Admin.Parts(Other, { title: 'name' }).check(
			Schema.makeFilter((stops) => (stops[0] as Other).name !== 'Sea' || 'Start on land.')
		)
	});
	type Other = typeof Other.Type;
	const told = (name: string) =>
		Admin.misfitsIn(Route.fields, { stops: [{ id: 'a', name }] }, { stops: [] }).map(
			({ text }) => text
		);
	expect(told('Port')).toEqual([]);
	expect(told('Sea')).toEqual(['Start on land.']);
});

test('a check that ends the reading keeps the checks behind it silent', () => {
	const Route = Schema.Struct({
		otherIds: Schema.Array(Schema.String.pipe(Admin.refersTo(() => Other))).check(
			Schema.makeFilter((ids: readonly string[]) => ids.length > 0 || 'Choose a stop.').abort(),
			Schema.makeFilter((ids) => ids.length > 1 || 'Choose two stops.')
		)
	});
	const told = (otherIds: readonly string[]) =>
		Admin.misfitsIn(Route.fields, { otherIds }, null).map(({ text }) => text);
	expect(told([])).toEqual(['Choose a stop.']);
	expect(told(['a'])).toEqual(['Choose two stops.']);
});

test('a stored record reads with a default where a field is missing, and never as another type', () => {
	const Kept = Schema.Struct(
		Admin.storedIn({
			name: Filled,
			list: Schema.NonEmptyArray(Short),
			note: Filled.pipe(Schema.withDecodingDefaultKey(Effect.succeed('none')))
		})
	);
	const read = Schema.decodeUnknownSync(Kept);
	expect(read({ name: '', list: ['too long'] })).toEqual({
		name: '',
		list: ['too long'],
		note: 'none'
	});
	expect(() => read({ list: ['a'] })).toThrow();
	expect(() => read({ name: 1, list: ['a'] })).toThrow();
});

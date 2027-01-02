import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter } from './testing/loans.ts';

const takes = (schema: Schema.Constraint, value: unknown) =>
	Schema.is(Schema.toType(schema))(value);

test.each([
	['https://example.com/a?b=c#d', true],
	['http://localhost:8080', true],
	['HTTPS://EXAMPLE.COM', true],
	['javascript:alert(1)', false],
	['JavaScript:alert(1)//https://example.com', false],
	['data:text/html,<b>x</b>', false],
	['//example.com', false],
	['example.com', false],
	['https://', false],
	['https:///example.com', false],
	['https://exa mple.com', false],
	['https://example.com\njavascript:alert(1)', false],
	['', false]
])('the address %j is taken: %s', (address, isTaken) => {
	expect(takes(Admin.Url(), address)).toBe(isTaken);
	expect(takes(Schema.NullOr(Admin.Url()), address)).toBe(isTaken);
});

test.each([
	['ada@example.com', true],
	['a.b+c@mail.example.org', true],
	['jörg@müller.example', true],
	['ada@example..com', false],
	['a\ud800@example.com', false],
	[`${'a'.repeat(243)}@example.com`, false],
	['ada@example', false],
	['ada', false],
	['ada@example.com, bob@example.com', false],
	['', false]
])('the email address %j is taken: %s', (address, isTaken) => {
	expect(takes(Admin.Email(), address)).toBe(isTaken);
});

test('a long text that is no email address is refused at once', () => {
	const started = performance.now();
	expect(takes(Admin.Email(), `a@${'.'.repeat(80_000)}@`)).toBe(false);
	expect(performance.now() - started).toBeLessThan(1000);
});

test.each([
	['DE', true],
	['XK', true],
	['ZZ', false],
	['EU', false],
	['UK', false],
	['SU', false],
	['de', false],
	['DEU', false],
	['', false]
])('the country %j is taken: %s', (code, isTaken) => {
	expect(takes(Admin.Country(), code)).toBe(isTaken);
});

test.each([
	['EUR', 12.34, 12.345, 'Enter at most 2 decimals.'],
	['JPY', 1200, 12.5, 'Enter a number without decimals.'],
	['KWD', 1.234, 1.2345, 'Enter at most 3 decimals.']
])('an amount in %s has the decimals of its currency', (currency, right, wrong, message) => {
	const money = Admin.Money(currency);
	expect(takes(money, right)).toBe(true);
	expect(takes(money, -right)).toBe(true);
	expect(takes(money, Infinity)).toBe(false);
	expect(String(Schema.decodeUnknownExit(money)(wrong))).toContain(message);
});

test.each(['Euro', 'eur', '€', ''])('%j is refused as a currency', (currency) => {
	expect(() => Admin.Money(currency)).toThrow(/Use a code with three capital letters, such as EUR/);
});

test.each([
	['Amber Kitchen', 'amber-kitchen'],
	['  Straße & Größe, 2. Stock! ', 'strasse-grosse-2-stock'],
	['Ørsted Café Łódź', 'orsted-cafe-lodz'],
	["Ada's œuvre", 'adas-oeuvre'],
	['Room 🚀 7', 'room-7'],
	['会議室', ''],
	['Кухня', ''],
	['🚀', ''],
	['---', '']
])('the name %j gives the slug %j', (name, slug) => {
	const { create } = placeActions(Admin.Slug({ from: 'name' }));
	expect(suggested(create, { name })).toBe(slug);
	expect(takes(Admin.Slug({ from: 'name' }), slug)).toBe(slug !== '');
});

const placeActions = (slug: Schema.Constraint, name: Schema.Constraint = Schema.String) => {
	const Place = Schema.Struct({ id: Schema.String, name, slug });
	const { fields } = Place;
	const create = Admin.Action('CreatePlace', {
		command: command('CreatePlace', { id: Schema.String, name: fields.name, slug: Schema.String }),
		right: MayEnter,
		title: 'Create place',
		given: { id: Admin.NewId }
	});
	const update = Admin.Action('UpdatePlace', {
		command: command('UpdatePlace', { id: Schema.String, slug: Schema.String }),
		right: MayEnter,
		on: Place,
		title: 'Update place',
		given: { id: 'id' }
	});
	return { create: { action: create, Place }, update: { action: update, Place } };
};

interface Making {
	readonly action: Admin.AnyAction;
	readonly Place: Admin.RecordSchema;
}

const suggested = ({ action, Place }: Making, typed: Readonly<Record<string, unknown>>) => {
	const slug = Admin.inputsOf(action, Place).find(({ id }) => id === 'slug');
	return slug && Admin.suggestedFor(action, 'slug', typed, slug);
};

test('a slug follows its field while a record is made, and not once it is stored', () => {
	const { create, update } = placeActions(
		Admin.Slug({ from: 'name' }).check(Schema.isMaxLength(12))
	);
	expect(suggested(create, { name: 'Amber Kitchen' })).toBe('amber-kitche');
	expect(suggested(create, { name: 'Amber house 12' })).toBe('amber-house');
	expect(suggested(update, { name: 'Amber Kitchen' })).toBeUndefined();
	const stored = ({ action, Place }: Making) =>
		Admin.inputsOf(action, Place).find(({ id }) => id === 'slug')?.isStored;
	expect([stored(create), stored(update)]).toEqual([false, true]);
});

test('a slug follows a text in several languages by the first one that has words', () => {
	const { text } = Admin.Languages({ en: 'English', de: 'German' });
	const { create } = placeActions(Admin.Slug({ from: 'name' }), text(Schema.String));
	expect(suggested(create, { name: { en: 'Kitchen', de: 'Küche' } })).toBe('kitchen');
	expect(suggested(create, { name: { en: ' ', de: 'Küche' } })).toBe('kuche');
	expect(suggested(create, { name: { en: '', de: '' } })).toBe('');
});

test('code may stand in several languages, and a value that is the same everywhere may not', () => {
	const { text } = Admin.Languages({ en: 'English', de: 'German' });
	const code = Admin.fieldOf('sample', text(Admin.Code({ language: 'json' })));
	expect(code).toMatchObject({ kind: 'code', optional: true });
	expect(code.texts.map(({ syntax }) => syntax)).toEqual(['json', 'json']);
	for (const same of [Admin.Url(), Admin.Email(), Admin.Slug({ from: 'name' }), Admin.Country()]) {
		expect(() => text(same)).toThrow(/Declare it once, beside the text/);
		expect(() => text(Schema.String, { en: same })).toThrow(/Declare it once, beside the text/);
		const withDefault = same.pipe(Schema.withDecodingDefaultKey(Effect.succeed('x')));
		expect(() => text(withDefault)).toThrow(/Declare it once, beside the text/);
	}
});

test('a stored record keeps values from before each check, and not those of another type', () => {
	const fields = {
		page: Schema.NullOr(Admin.Url().annotate({ title: 'Page' })),
		contact: Admin.Email()
			.check(Schema.isMaxLength(5))
			.pipe(Schema.withDecodingDefaultKey(Effect.succeed('a@b.c'))),
		price: Schema.optionalKey(Admin.Money('EUR').check(Schema.isGreaterThan(0))),
		name: Schema.String.check(Schema.isNonEmpty())
	};
	const Kept = Schema.Struct(Admin.storedIn(fields));
	const old = { page: 'javascript:alert(1)', contact: 'old', price: 1.234, name: 'A' };
	const read = Schema.decodeUnknownSync(Kept);
	expect(read(old)).toEqual(old);
	expect(Schema.encodeUnknownSync(Kept)(old)).toEqual(old);
	expect(read({ page: null, name: 'A' })).toEqual({ page: null, contact: 'a@b.c', name: 'A' });
	for (const older of [{ contact: 'longer' }, { price: -1 }, { name: '' }])
		expect(read({ ...old, ...older })).toEqual({ ...old, ...older });
	expect(() => read({ ...old, page: 7 })).toThrow();
	expect(() => read({ ...old, name: undefined })).toThrow();
	expect(Admin.fieldOf('page', Kept.fields.page)).toMatchObject({ kind: 'url', title: 'Page' });
	expect(takes(fields.page, old.page)).toBe(false);
});

import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as Struct from 'effect/Struct';
import * as TestClock from 'effect/testing/TestClock';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import * as Admin from '#repo/core/internal';
import { bindField } from './bind.ts';
import { fieldTypes } from './registry.ts';
import { text } from './text.ts';
import { bookChoices } from './testing/books.ts';

const schemas = {
	page: Admin.Url(),
	contact: Admin.Email(),
	slug: Admin.Slug({ from: 'name' }).check(Schema.isMaxLength(20)),
	layout: Admin.Code({ language: 'json' }),
	madeIn: Schema.NullOr(Admin.Country()),
	price: Schema.NullOr(Admin.Money('EUR')),
	yen: Admin.Money('JPY'),
	fee: Schema.NullOr(Admin.Money('EUR').check(Schema.isGreaterThanOrEqualTo(0))),
	deposit: Admin.Money('EUR').check(Schema.isGreaterThan(0)),
	change: Admin.Money('EUR').check(Schema.isBetween({ minimum: -50, maximum: 50 }))
};
type Id = keyof typeof schemas;

const bind = (id: Id, isStored = false) =>
	bindField<unknown>(fieldTypes, { ...Admin.fieldOf(id, schemas[id]), isStored });

const Look = Schema.Literals(['open', 'readOnly', 'busy', 'error']);
const FormMessage = UiSchema.TaggedEnum({ Typed: { draft: Schema.String } });

const Form = Html.component({
	name: 'Form',
	props: Schema.Struct({
		id: Schema.Literals(Struct.keys(schemas)),
		draft: Schema.String,
		isStored: Schema.Boolean,
		look: Look
	}),
	model: Schema.Struct({ draft: Schema.String }),
	message: FormMessage
}).make({
	init: ({ props: { draft } }) => ({ draft }),
	update: { Typed: (_, { draft }) => ({ draft }) },
	view: (h, { draft }) => {
		const { id, isStored, look } = h.props;
		return h.div.children(
			bind(id, isStored).input(h, {
				id: h.id(id),
				drafts: { [id]: draft },
				readOnly: look === 'readOnly',
				busy: look === 'busy',
				error: look === 'error' ? 'Check this.' : undefined,
				onChange: (draft) => FormMessage.Typed({ draft })
			})
		);
	}
});

const Value = Schema.Union([Schema.String, Schema.Number, Schema.Null]);

const Shown = Html.component({
	name: 'Shown',
	props: Schema.Struct({ id: Schema.String, value: Value, linked: Schema.Boolean }),
	model: Schema.Null,
	message: Schema.Never
}).make({
	init: () => null,
	update: {},
	view: (h) => {
		const { id, value, linked } = h.props;
		const field = bind(id as Id);
		return h.div.children(
			h.p.id('cell').children(field.cell(h, { value, linked, record: 'cell' })),
			h.div.id('page').children(field.display(h, { value, record: 'page' }))
		);
	}
});

beforeAll(async () => {
	for (const id of Object.keys(schemas) as Id[]) {
		await fieldTypes[bind(id).kind as 'url'].load?.();
		await bind(id).preload?.();
	}
});

afterEach(() => vi.unstubAllGlobals());

const speak = (lang: string) => vi.stubGlobal('document', { documentElement: { lang } });

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const host = Layer.build(Layer.provideMerge(TestHost.layer(), TestClock.layer()));

const fill = Effect.fn(function* (
	id: Id,
	options: {
		readonly draft?: string;
		readonly isStored?: boolean;
		readonly look?: typeof Look.Type;
	} = {}
) {
	const context = yield* host;
	const play = yield* Effect.provideContext(
		HtmlPlay.make(Form.pipe(Component.provide(bookChoices())), {
			id,
			draft: '',
			isStored: false,
			look: 'open',
			...options
		}),
		context
	);
	yield* Effect.provideContext(TestHost.settle, context);
	return { ...play, draft: () => play.root.model()?.draft };
});

const show = Effect.fn(function* (id: Id, value: typeof Value.Type, linked = false) {
	const play = yield* Effect.provideContext(
		HtmlPlay.make(Shown, { id, value, linked }),
		yield* host
	);
	const textIn = (part: string) => play.root.all(Locator.attr('id', part)).map(Locator.textOf)[0];
	const links = () => play.root.all(HtmlLocator.role('link')).length;
	return { ...play, texts: () => [textIn('cell'), textIn('page')], links };
});

const PAGE = 'https://example.com/a?b=1&c=2';

test('a web address is a link into a new tab, and a plain text inside the link of a row', () =>
	run(
		Effect.gen(function* () {
			const page = yield* show('page', PAGE);
			const name = `${PAGE} (opens in a new tab)`;
			expect(page.root.all(HtmlLocator.role('link', { name }))).toHaveLength(2);
			const link = Locator.inside(Locator.attr('id', 'page'), Locator.tag('a'));
			yield* page.expect(link).toHaveAttribute('href', PAGE);
			yield* page.expect(link).toHaveAttribute('target', '_blank');
			yield* page.expect(link).toHaveAttribute('rel', 'noopener noreferrer');
			const linked = yield* show('page', PAGE, true);
			expect([linked.texts()[0], linked.links()]).toEqual([PAGE, 1]);
		})
	));

test.each([
	['page', 'javascript:alert(1)'],
	['page', 'example.com'],
	['page', '<img src=x onerror=alert(1)>'],
	['contact', 'Ada, second floor'],
	['contact', 'javascript:alert(1)'],
	['contact', 'a\ud800@example.com']
] as const)('%s shows the old text %j without a link', (id, old) =>
	run(
		Effect.gen(function* () {
			const shown = yield* show(id, old);
			expect(shown.texts()).toEqual([old, old]);
			expect(shown.links()).toBe(0);
			yield* shown.expect(Locator.tag('img')).toBeAbsent();
		})
	)
);

test('an email address opens the mail program, and a button copies it', () =>
	run(
		Effect.gen(function* () {
			const address = "o'neil+a?cc=eve@example.com";
			const mail = yield* show('contact', address);
			const link = Locator.inside(Locator.attr('id', 'page'), Locator.tag('a'));
			yield* mail.expect(link).toHaveAttribute('href', "mailto:o'neil%2Ba%3Fcc%3Deve@example.com");
			const name = `${address} (opens your mail app)`;
			expect(mail.root.all(HtmlLocator.role('link', { name }))).toHaveLength(2);
			expect(mail.root.all(HtmlLocator.role('button', { name: 'Copy Contact' }))).toHaveLength(2);
			const linked = yield* show('contact', address, true);
			expect([linked.texts()[0], linked.links()]).toEqual([address, 1]);
		})
	));

test('an empty value is a dash without a link, a button or an error', () =>
	run(
		Effect.gen(function* () {
			for (const id of Object.keys(schemas) as Id[]) {
				const empty = yield* show(id, null);
				expect(empty.texts()).toEqual(['-', '-']);
				expect(empty.links()).toBe(0);
				yield* empty.expect(HtmlLocator.role('button')).toBeAbsent();
			}
		})
	));

test.each([
	['en', 'DE', 'Germany'],
	['de', 'DE', 'Deutschland'],
	['ja', 'DE', 'ドイツ'],
	['de', 'ZZ', 'ZZ'],
	['en', 'UK', 'UK'],
	['en', 'Germany', 'Germany']
])('in %s the country %s reads %s', (lang, code, name) => {
	speak(lang);
	expect(bind('madeIn').text({ value: code })).toBe(name);
});

const spaced = (text: string) => text.replaceAll('\u00a0', ' ');

test.each([
	['en', 'price', 1234.5, '€1,234.50'],
	['de', 'price', 1234.5, '1.234,50 €'],
	['ja', 'price', 1234.5, '€1,234.50'],
	['en', 'yen', -1234, '-¥1,234'],
	['de', 'yen', 1234, '1.234 ¥'],
	['ja', 'yen', 1234, '￥1,234'],
	['en', 'price', 12.345, '€12.345'],
	['en', 'price', 0, '€0.00']
] as const)('in %s the %s %d reads %s', (lang, id, value, shown) => {
	speak(lang);
	expect(spaced(bind(id).text({ value }))).toBe(shown);
});

test.each([
	['en', '12,50', 12.5],
	['en', '12.50', 12.5],
	['en', '1.234,56 €', 1234.56],
	['en', '€1,234.56', 1234.56],
	['en', 'EUR 1,234,567', 1_234_567],
	['en', '1 234,56', 1234.56],
	['en', '1’234.56', 1234.56],
	['en', '−12.5', -12.5],
	['en', '-€12.50', -12.5],
	['en', '１２．５０', 12.5],
	['en', '12.345', 12.345],
	['en', '0,125', 0.125],
	['en', '1,234', undefined],
	['de', '1.234', undefined],
	['de', '12,345', 12.345],
	['de', '1.234,56 €', 1234.56],
	['de', '1,234.56', 1234.56],
	['ja', '12.50', 12.5],
	['en', '1,23,456.00', undefined],
	['en', '1,2,3', undefined],
	['en', '$12.50', undefined],
	['en', '12.50 USD', undefined],
	['en', '12..50', undefined],
	['en', '12.50.', undefined],
	['en', '1e3', undefined],
	['en', '12 or 13', undefined],
	['en', '99999999999999999.99', undefined],
	['en', '€', undefined],
	['en', '', undefined]
])('in %s the typed amount %j is %s', (lang, draft, amount) => {
	speak(lang);
	expect(bind('price').parse(draft)).toBe(amount);
});

test('an amount in a currency without decimals takes the separator of its language', () => {
	speak('en');
	expect(['1,234', '¥1,234', '1234 JPY'].map(bind('yen').parse)).toEqual([1234, 1234, 1234]);
	speak('ja');
	expect(['￥1,234', '1.234'].map(bind('yen').parse)).toEqual([1234, 1.234]);
	speak('de');
	expect(['1.234 ¥', '1,234'].map(bind('yen').parse)).toEqual([1234, 1.234]);
});

test.each(['en', 'de', 'ja', 'ar'])('in %s a stored amount comes back as it was', (lang) => {
	speak(lang);
	const { draft, parse } = bind('price');
	for (const amount of [0, 0.05, 12.5, 12.345, 1234.567, 1_234_567.89, -1234.5])
		expect(parse(draft(amount))).toBe(amount);
});

test('a person hears the currency of an amount, and sees its sign where the language puts it', () =>
	run(
		Effect.gen(function* () {
			for (const [lang, sign, name, side] of [
				['en', '€', 'Euro', 'left'],
				['de', '€', 'Euro', 'right'],
				['ja', '€', 'ユーロ', 'left']
			] as const) {
				speak(lang);
				const form = yield* fill('price', { draft: '12' });
				const input = HtmlLocator.label('Price (optional)');
				yield* form.expect(input).toHaveAttribute('aria-describedby', /-currency$/);
				yield* form.expect(Locator.text(name)).toExist();
				yield* form.expect(Locator.text(sign)).toHaveAttribute('class', new RegExp(`${side}-2.5`));
				yield* form.type(input, '12,50');
				expect(form.draft()).toBe('12,50');
			}
		})
	));

test.each([
	['price', 'text'],
	['change', 'text'],
	['fee', 'decimal'],
	['deposit', 'decimal']
] as const)('the keyboard of a phone has a minus for %s when it may be negative', (id, keyboard) =>
	run(
		Effect.gen(function* () {
			const form = yield* fill(id);
			const { title, optional } = bind(id);
			const input = HtmlLocator.label(optional ? `${title} (optional)` : title);
			yield* form.expect(input).toHaveAttribute('inputmode', keyboard);
		})
	)
);

test('a person finds Germany by its name, and an optional country can be emptied', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill('madeIn');
			const trigger = HtmlLocator.role('combobox', { name: 'Made in (optional)' });
			const offered = () => form.root.all(HtmlLocator.role('option')).map(Locator.textOf);
			yield* form.click(trigger);
			expect(offered()).toHaveLength(250);
			yield* form.type(HtmlLocator.label('Search made in'), 'germ');
			expect(offered()).toEqual(['Germany']);
			yield* form.click(HtmlLocator.role('option', { name: 'Germany' }));
			expect(form.draft()).toBe('DE');
			yield* form.expect(trigger).toHaveText('Germany');
			yield* form.click(trigger);
			yield* form.click(HtmlLocator.role('option', { name: 'None' }));
			expect(form.draft()).toBe('');
		})
	));

test('a German page offers the countries by their German names', () =>
	run(
		Effect.gen(function* () {
			speak('de');
			const form = yield* fill('madeIn', { draft: 'DE' });
			const trigger = HtmlLocator.role('combobox', { name: 'Made in (optional)' });
			yield* form.expect(trigger).toHaveText('Deutschland');
			yield* form.click(trigger);
			const [none, ...names] = form.root.all(HtmlLocator.role('option')).map(Locator.textOf);
			expect(none).toBe('None');
			expect(names.indexOf('Österreich')).toBeLessThan(names.indexOf('Zypern'));
			expect(names.indexOf('Österreich')).toBeGreaterThan(names.indexOf('Oman'));
		})
	));

test.each([
	['de', 'osterreich', ['Österreich']],
	['da', 'faeroerne', ['Færøerne']],
	['fr', 'papouasie nouvelle guinee', ['Papouasie-Nouvelle-Guinée']]
])('on a page in %s a person who types %s is offered %j', (language, typed, expected) =>
	run(
		Effect.gen(function* () {
			speak(language);
			const form = yield* fill('madeIn');
			yield* form.click(HtmlLocator.role('combobox', { name: 'Made in (optional)' }));
			yield* form.type(HtmlLocator.label('Search made in'), typed);
			expect(form.root.all(HtmlLocator.role('option')).map(Locator.textOf)).toEqual(expected);
		})
	)
);

test('a stored slug is locked until a person opens it, and a new or an empty one is open', () =>
	run(
		Effect.gen(function* () {
			const slug = HtmlLocator.label('Slug');
			const lockedSlug = Locator.and(slug, Locator.attr('readonly', ''));
			const change = HtmlLocator.role('button', { name: 'Change the slug' });
			const stored = yield* fill('slug', { draft: 'amber', isStored: true });
			yield* stored.expect(slug).toHaveAttribute('readonly', '');
			yield* stored.click(change);
			yield* stored.expect(lockedSlug).toBeAbsent();
			yield* stored.expect(change).toBeAbsent();
			yield* stored.type(slug, '');
			yield* stored.type(slug, 'birch');
			expect(stored.draft()).toBe('birch');
			for (const open of [
				yield* fill('slug', { draft: 'amber' }),
				yield* fill('slug', { isStored: true })
			]) {
				yield* open.expect(slug).toExist();
				yield* open.expect(lockedSlug).toBeAbsent();
				yield* open.expect(change).toBeAbsent();
			}
			const closed = yield* fill('slug', { draft: 'amber', isStored: true, look: 'readOnly' });
			yield* closed.expect(slug).toHaveAttribute('readonly', '');
			yield* closed.expect(change).toBeAbsent();
		})
	));

test('code has a number for each line and names its language', () =>
	run(
		Effect.gen(function* () {
			const code = ['{', '  "a": 1,', '', '}'].join('\n');
			const page = yield* show('layout', code);
			const region = HtmlLocator.role('region', { name: 'Layout, json' });
			yield* page.expect(region).toHaveAttribute('tabindex', '0');
			yield* page.expect(region).toHaveText('1 2 3 4{ "a": 1, }');
			const form = yield* fill('layout', { draft: code });
			const input = HtmlLocator.label('Layout (json, optional)');
			const lines = 'a\r\nb\rc\nd\n';
			yield* form.type(input, lines);
			expect(form.draft()).toBe(lines);
			const [numbers] = form.root.all(Locator.tag('pre')).map(Locator.textOf);
			expect(numbers).toBe('1\n2\n3\n4\n5');
			expect(bind('layout').parse('  a\n')).toBe('  a\n');
		})
	));

test('each kind can be read-only, and an error stands at its input', () =>
	run(
		Effect.gen(function* () {
			const drafts = {
				page: [PAGE, PAGE],
				contact: ['ada@example.com', 'ada@example.com'],
				slug: ['amber', 'amber'],
				layout: ['{}', '{}'],
				madeIn: ['DE', 'Germany'],
				price: ['12.50', '€12.50'],
				yen: ['1200', '¥1,200'],
				fee: ['12.50', '€12.50'],
				deposit: ['12.50', '€12.50'],
				change: ['12.50', '€12.50']
			};
			for (const id of Object.keys(schemas) as Id[]) {
				const [draft, shown] = drafts[id] as [string, string];
				const { title, syntax } = bind(id);
				const closed = yield* fill(id, { draft, look: 'readOnly' });
				const name = syntax === undefined ? title : `${title} (${syntax})`;
				const input = HtmlLocator.label(name);
				yield* closed.expect(input).toHaveValue(shown);
				yield* closed.expect(input).toHaveAttribute('readonly', '');
				const refused = yield* fill(id, { draft, look: 'error' });
				yield* refused
					.expect(Locator.attr('aria-invalid', 'true'))
					.toHaveAttribute('aria-describedby', /-note/);
			}
		})
	));

test('a project keeps its own kind named url or code', () => {
	const own = { ...text, text: ({ value }: { readonly value: string }) => `own ${value}` };
	for (const kind of ['url', 'code']) {
		const field = Admin.fieldOf('home', Schema.String.annotate({ admin: { kind } }));
		const { parse, text: textOf } = bindField<unknown>({ ...fieldTypes, [kind]: own }, field);
		expect(textOf({ value: 'x' })).toBe('own x');
		expect(parse('javascript:x')).toBe('javascript:x');
		expect(field.optional).toBe(kind === 'code');
	}
});

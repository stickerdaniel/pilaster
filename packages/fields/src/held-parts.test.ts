import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { fieldOf, labelOfList, Languages, Parts, refersTo } from '#repo/core/internal';
import { bindField } from './bind.ts';
import { fieldTypes } from './registry.ts';

const Printer = Schema.Struct({ id: Schema.String, name: Schema.String });
const Edition = Schema.Struct({
	id: Schema.String,
	year: Schema.Int,
	title: Languages({ en: 'English', de: 'German' }).text(Schema.String),
	printerId: Schema.NullOr(Schema.String.pipe(refersTo(() => Printer)))
});
const editions = bindField<unknown>(
	fieldTypes,
	fieldOf('editions', Parts(Edition, { title: 'year' }))
);
const label = labelOfList([['printerId', labelOfList([['north', 'North press']])]]);

const Shown = Html.component({
	name: 'Shown',
	props: Schema.Struct({ value: Schema.Array(Schema.Unknown) }),
	model: Schema.Null,
	message: Schema.Never
}).make({
	init: () => null,
	update: {},
	view: (h) => {
		const { value } = h.props;
		return h.div.children(
			h.p.children(editions.cell(h, { value })),
			h.section.children(
				editions.display(h, {
					value,
					label,
					hrefOf: (id, relation) => (relation === Printer ? `/printers/${id}` : undefined)
				})
			)
		);
	}
});

const show = Effect.fn(function* (value: readonly unknown[]) {
	const { root } = yield* HtmlPlay.make(Shown, { value });
	const textsOf = (tag: string) => root.all(Locator.tag(tag)).map(Locator.textOf);
	return { root, textsOf };
});

const edition = (id: string, year: number, printerId: string | null, en = '', de = '') => ({
	id,
	year,
	title: { en, de },
	printerId
});

test('parts read as a table with the look of each field, and a cell says how many there are', () =>
	Effect.gen(function* () {
		const { root, textsOf } = yield* show([
			edition('a', 1998, 'north', 'First', 'Erste'),
			edition('b', 2004, 'secret')
		]);
		expect(textsOf('p')[0]).toBe('2 editions');
		expect(textsOf('th')).toEqual(['Year', 'Title', 'Printer']);
		expect(textsOf('td')).toEqual([
			'1,998',
			'EnglishFirstGermanErste',
			'North press',
			'2,004',
			'-',
			'secret'
		]);
		const links = root.all(HtmlLocator.role('link', { name: 'North press' }));
		expect(links.map((link) => link.attrs?.['href'])).toEqual(['/printers/north']);
		expect(root.all(HtmlLocator.role('region', { name: 'Editions' }))).toHaveLength(1);
	}).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

test('one part is one of its noun, and no part is a dash', () =>
	Effect.gen(function* () {
		const one = yield* show([edition('a', 1998, null)]);
		expect(one.textsOf('p')[0]).toBe('1 edition');
		const none = yield* show([]);
		expect([none.textsOf('p')[0], none.textsOf('section')[0]]).toEqual(['-', '-']);
	}).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

const Office = Schema.Struct({ id: Schema.String, street: Schema.String, city: Schema.String });
const office = Parts(Office, { title: 'city', most: 1, noun: { one: 'office', other: 'offices' } });

test('a record that has one of something reads it as one row, and takes no second', () =>
	Effect.gen(function* () {
		const one = { id: 'a', street: '4 Mill Lane', city: 'Aachen' };
		const shownOffice = bindField<unknown>(fieldTypes, fieldOf('office', office));
		const Page = Html.component({
			name: 'Page',
			model: Schema.Null,
			message: Schema.Never
		}).make({
			init: () => null,
			update: {},
			view: (h) =>
				h.div.children(
					h.p.children(shownOffice.cell(h, { value: [one] })),
					h.section.children(shownOffice.display(h, { value: [one] }))
				)
		});
		const { root } = yield* HtmlPlay.make(Page, {});
		const textsOf = (tag: string) => root.all(Locator.tag(tag)).map(Locator.textOf);
		expect(textsOf('p')[0]).toBe('1 office');
		expect(textsOf('td')).toEqual(['4 Mill Lane', 'Aachen']);
		const takes = Schema.is(office);
		expect([takes([one]), takes([one, { ...one, id: 'b' }])]).toEqual([true, false]);
	}).pipe(Effect.scoped, Effect.provide(TestHost.layer()), Effect.runPromise));

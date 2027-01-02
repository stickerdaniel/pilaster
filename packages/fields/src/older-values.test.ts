import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import * as TestClock from 'effect/testing/TestClock';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { beforeAll, expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { bindField } from './bind.ts';
import { fieldTypes } from './registry.ts';
import { bookChoices } from './testing/books.ts';

const Named = Schema.Struct({ id: Schema.String, name: Schema.String });
const like = (kind: string) => Schema.String.annotate({ admin: { kind } as never });
const length = { admin: { kind: 'duration', unit: 'minutes' } } as const;
const short = Schema.String.check(Schema.isMaxLength(3));
const Filled = Schema.String.check(Schema.isNonEmpty());
const Leg = Schema.Struct({ id: Schema.String, port: Filled });
const unsafe = 'javascript:alert(1)';
const file = { key: '', name: '', type: '', size: -1 };

const older: Record<
	string,
	readonly [schema: Schema.Constraint, value: unknown, shown: string, onPage?: string]
> = {
	emptyText: [Filled, '', '-'],
	longerText: [short, 'seaside', 'seaside'],
	longText: [short.annotate({ admin: { kind: 'longText' } }), 'seaside', 'seaside'],
	markdown: [short.annotate({ admin: { kind: 'markdown' } }), '**seaside**', 'seaside'],
	markup: [Admin.Markup(), `<a href="${unsafe}">x</a><script>y</script>`, 'x'],
	number: [Schema.Int.check(Schema.isGreaterThan(0)), -1.5, '-1.5'],
	choices: [Admin.Choices({ web: 'Web', fair: 'Fair' }), ['web', 'web'], 'Web'],
	tags: [Admin.Tags({ most: 1 }), ['', 'sea', 'sea'], 'sea'],
	date: [like('date'), '2027-13-45', '2027-13-45'],
	noDate: [like('date'), 'soon', 'soon'],
	dateTime: [Schema.Finite.annotate({ admin: { kind: 'dateTime' } }), -1.5, '1969'],
	time: [like('time'), '25:99', '25:99'],
	duration: [Schema.Finite.annotate(length), -90.5, '-1 h 30 min'],
	relation: [Schema.String.annotate({ admin: { relation: () => Named } }), '', '-'],
	relations: [
		Schema.Array(Schema.String.annotate({ admin: { relation: () => Named } })).check(
			Schema.isMaxLength(1)
		),
		['7', '7', '8'],
		'8'
	],
	parts: [
		Admin.Parts(Leg, { title: 'port', most: 1 }),
		[
			{ id: 'a', port: '' },
			{ id: 'b', port: 'North' }
		],
		'2 parts',
		'-North'
	],
	address: [
		Admin.Address(),
		{ street: '', line2: '', postalCode: '', city: 'Aachen', country: 'XX' },
		'Aachen'
	],
	file: [Admin.Attachment({ most: '1 MB' }), file, ''],
	picture: [Admin.Picture({ most: '1 MB' }), file, ''],
	url: [Admin.Url(), unsafe, unsafe],
	email: [Admin.Email(), 'nobody?cc=x', 'nobody?cc=x'],
	slug: [Admin.Slug({ from: 'name' }), 'Not A Slug', 'Not A Slug'],
	code: [Admin.Code({ language: 'json' }).check(Schema.isMaxLength(1)), '{ no', '{ no'],
	country: [Admin.Country(), 'XX', 'XX'],
	noCountry: [Admin.Country(), 'nowhere', 'nowhere'],
	money: [Admin.Money('EUR'), 1.005, '1.0'],
	secret: [Admin.Secret(short), 'sealed.0123456789abcdef', ''],
	entries: [
		Admin.Entries({ most: 1 }),
		[
			{ key: 'a', value: '1' },
			{ key: 'a', value: '' }
		],
		'a'
	]
};

const fieldFor = (id: string) => {
	const [schema] = older[id] ?? [Schema.Never];
	return bindField<unknown>(fieldTypes, Admin.fieldOf(id, schema));
};

const draftOf = (id: string) => fieldFor(id).draft(older[id]?.[1] as never);

const FormMessage = UiSchema.TaggedEnum({ Typed: { draft: Schema.String }, WentBack: {} });

const OldValue = Html.component({
	name: 'OldValue',
	props: Schema.Struct({ id: Schema.String }),
	model: Schema.Struct({ draft: Schema.String }),
	message: FormMessage
}).make({
	init: ({ props: { id } }) => ({ draft: draftOf(id) }),
	update: {
		Typed: (_, { draft }) => ({ draft }),
		WentBack: ($) => ({ draft: draftOf($.props.id) })
	},
	view: (h, { draft }) => {
		const { id } = h.props;
		const field = fieldFor(id);
		const value = older[id]?.[1];
		return h.div.children(
			h.div.id('cell').children(field.cell(h, { value, record: 'cell', now: 0 })),
			h.div.id('page').children(field.display(h, { value, record: 'page', now: 0 })),
			h.div.id('form').children(
				field.input(h, {
					id: h.id(id),
					drafts: { [id]: draft },
					readOnly: false,
					busy: false,
					onChange: (draft) => FormMessage.Typed({ draft })
				})
			),
			h.button.on('click', FormMessage.WentBack()).children('Back')
		);
	}
});

beforeAll(async () => {
	for (const id of Object.keys(older)) {
		const field = fieldFor(id);
		await (fieldTypes as Record<string, { load?: () => Promise<unknown> }>)[field.kind]?.load?.();
		await field.preload?.();
	}
});

const open = Effect.fnUntraced(function* (id: string) {
	const context = yield* Layer.build(Layer.provideMerge(TestHost.layer(), TestClock.layer()));
	const play = yield* Effect.provideContext(
		HtmlPlay.make(OldValue.pipe(Component.provide(bookChoices())), { id }),
		context
	);
	yield* Effect.provideContext(TestHost.settle, context);
	return play;
});

test.each(Object.keys(older))('a stored value that %s refuses today stays on the page', (id) =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { root } = yield* open(id);
				const textIn = (part: string) =>
					root.all(Locator.attr('id', part)).map(Locator.textOf).join('');
				const [, , shown = '', onPage = shown] = older[id] ?? [];
				expect(textIn('cell')).toContain(shown);
				expect(textIn('page')).toContain(onPage);
				const links = Locator.inside(Locator.attr('id', 'page'), HtmlLocator.role('link'));
				expect(root.all(links)).toEqual([]);
			})
		)
	)
);

test('a list with a key twice stays when the person takes a change back', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const { root, click } = yield* open('entries');
				const lines = HtmlLocator.role('group', { name: /^Line/ });
				expect(root.all(lines)).toHaveLength(2);
				const second = HtmlLocator.role('group', { name: 'Line 2' });
				yield* click(Locator.inside(second, HtmlLocator.role('button', { name: 'Remove a' })));
				expect(root.all(lines)).toHaveLength(1);
				yield* click(HtmlLocator.role('button', { name: 'Back' }));
				expect(root.all(lines)).toHaveLength(2);
			})
		)
	));

import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import type * as Scope from 'effect/Scope';
import * as TestClock from 'effect/testing/TestClock';
import { Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { Locator, TestHost } from 'effect/ui/testing';
import { beforeAll, expect, test } from 'vitest';
import { fieldOf, folded } from '#repo/core/internal';
import { bindField } from './bind.ts';
import { ChoicesUnread, ReadChoices } from './choices.ts';
import { fieldTypes } from './registry.ts';

const city = bindField<unknown>(
	fieldTypes,
	fieldOf('city', Schema.String.annotate({ admin: { offersUsed: true } })),
	'Guests'
);

beforeAll(() => city.preload?.());

const FormMessage = UiSchema.TaggedEnum({
	Typed: { draft: Schema.String },
	Saved: {},
	Replaced: {}
});

const Form = Html.component({
	name: 'Form',
	props: Schema.Struct({ draft: Schema.String, readOnly: Schema.Boolean }),
	model: Schema.Struct({ draft: Schema.String, busy: Schema.Boolean }),
	message: FormMessage
}).make({
	init: ({ props: { draft } }) => ({ draft, busy: false }),
	update: {
		Typed: ($, { draft }) => $.evolve({ draft }),
		Saved: ($) => $.evolve({ busy: true }),
		Replaced: ($) => $.evolve({ draft: 'Paris' })
	},
	view: (h, { draft, busy }) =>
		h.form.on('submit', FormMessage.Saved()).children(
			city.input(h, {
				id: h.id('city'),
				drafts: { city: draft },
				readOnly: h.props.readOnly,
				busy,
				invalid: draft === 'Atlantis',
				help: 'Where the guest lives',
				placeholder: 'Any city',
				onChange: (typed) => FormMessage.Typed({ draft: typed })
			}),
			h.button.attr('type', 'button').on('click', FormMessage.Replaced()).children('Replace')
		)
});

const CITIES = ['Berlin', 'Bern', 'Bergen', 'Oberberg', 'Paris'];

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const input = HtmlLocator.label('City (optional)');
const option = (name: string) => HtmlLocator.role('option', { name });

const fill = Effect.fn(function* (
	options: {
		readonly draft?: string;
		readonly readOnly?: boolean;
		readonly takes?: '1 second';
		readonly refused?: boolean;
		readonly cities?: readonly string[];
	} = {}
) {
	const { draft = '', readOnly = false, takes, refused = false, cities = CITIES } = options;
	const asked: string[] = [];
	const answers = ReadChoices.toLayer(({ search }) =>
		Effect.gen(function* () {
			asked.push(search);
			if (takes) yield* Effect.sleep(takes);
			if (refused) return yield* new ChoicesUnread({ refused });
			const found = cities.filter((each) => folded(each).includes(folded(search)));
			return { entries: found.map((label) => ({ id: label, label })), complete: false };
		})
	);
	const context = yield* Layer.build(Layer.provideMerge(TestHost.layer(), TestClock.layer()));
	const play = yield* Effect.provideContext(
		HtmlPlay.make(Form.pipe(Component.provide(answers)), { draft, readOnly }),
		context
	);
	return {
		...play,
		asked,
		draft: () => play.root.model()?.draft,
		attrs: () => play.root.get(input).attrs ?? {},
		offered: () => play.root.all(HtmlLocator.role('option')).map(Locator.textOf),
		told: () => play.root.all(HtmlLocator.role('status')).map(Locator.textOf).join(''),
		wait: (duration: '299 millis' | '300 millis' | '1 millis' | '1 second') =>
			Effect.andThen(
				Effect.provideContext(TestClock.adjust(duration), context),
				Effect.provideContext(TestHost.settle, context)
			)
	};
});

test('a person who pauses is offered the texts that others have, and hears how many', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill();
			yield* form.focus(input);
			yield* form.type(input, 'b');
			yield* form.wait('299 millis');
			yield* form.type(input, 'berl');
			yield* form.wait('299 millis');
			expect(form.asked).toEqual([]);
			yield* form.wait('1 millis');
			expect(form.asked).toEqual(['berl']);
			expect(form.offered()).toEqual(['Berlin']);
			expect(form.told()).toBe('1 suggestion');
			yield* form.type(input, 'ber');
			yield* form.wait('300 millis');
			expect(form.offered()).toEqual(['Berlin', 'Bern', 'Bergen', 'Oberberg']);
			expect(form.told()).toBe('4 suggestions');
			yield* form.click(option('Bern'));
			yield* form.expect(input).toHaveValue('Bern');
			expect(form.draft()).toBe('Bern');
			expect(form.offered()).toEqual([]);
			yield* form.wait('1 second');
			expect(form.asked).toEqual(['berl', 'ber']);
		})
	));

test('a browser that tells the taken offer once more opens no longer one', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill({ cities: ['Bern', 'Bernau'] });
			yield* form.focus(input);
			yield* form.type(input, 'ber');
			yield* form.wait('300 millis');
			yield* form.click(option('Bern'));
			yield* form.type(input, 'Bern');
			yield* form.wait('1 second');
			expect(form.offered()).toEqual([]);
			expect(form.asked).toEqual(['ber']);
			yield* form.type(input, 'Berna');
			yield* form.wait('300 millis');
			expect(form.offered()).toEqual(['Bernau']);
		})
	));

test('the offers follow the letters before the next answer, and the text itself is no offer', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill();
			yield* form.focus(input);
			yield* form.type(input, 'ber');
			yield* form.wait('300 millis');
			yield* form.type(input, 'bern');
			expect(form.asked).toEqual(['ber']);
			expect(form.offered()).toEqual(['Bern']);
			yield* form.type(input, 'Bern');
			expect(form.offered()).toEqual([]);
			yield* form.wait('300 millis');
			expect(form.asked).toEqual(['ber', 'Bern']);
			expect(form.offered()).toEqual([]);
		})
	));

test('letters that come while the input has no focus ask nothing', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill();
			yield* form.type(input, 'ber');
			yield* form.wait('1 second');
			expect(form.draft()).toBe('ber');
			expect(form.asked).toEqual([]);
			yield* form.focus(input);
			yield* form.type(input, 'berl');
			yield* form.wait('300 millis');
			expect(form.asked).toEqual(['berl']);
			yield* form.blur(input);
			yield* form.type(input, 'bern');
			yield* form.wait('1 second');
			expect(form.asked).toEqual(['berl']);
			expect(form.offered()).toEqual([]);
		})
	));

test('the input tells its example, its note and its mistake as a plain one does', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill();
			const { placeholder, 'aria-describedby': note = '' } = form.attrs();
			expect(placeholder).toBe('Any city');
			expect(Locator.textOf(form.root.get(Locator.attr('id', note)))).toBe('Where the guest lives');
			expect(form.attrs()).not.toHaveProperty('aria-invalid');
			yield* form.type(input, 'Atlantis');
			expect(form.attrs()).toHaveProperty('aria-invalid', 'true');
		})
	));

test('nobody types on while the form is sent', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill({ draft: 'Bern' });
			expect(form.attrs()).not.toHaveProperty('readonly');
			yield* form.submit(input);
			expect(form.attrs()).toHaveProperty('readonly');
		})
	));

test('an empty input asks nothing, and a text that nobody has opens nothing', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill({ draft: 'Bern' });
			yield* form.focus(input);
			yield* form.type(input, '');
			yield* form.press('ArrowDown');
			yield* form.type(input, '  ');
			yield* form.wait('1 second');
			expect(form.asked).toEqual([]);
			yield* form.type(input, 'Rome');
			yield* form.wait('300 millis');
			expect(form.asked).toEqual(['Rome']);
			yield* form.expect(input).toHaveAttribute('aria-expanded', 'false');
			expect(form.told()).toBe('');
			expect(form.draft()).toBe('Rome');
		})
	));

test('the text of the person is the value while an answer is on its way and when it comes', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill({ takes: '1 second' });
			yield* form.focus(input);
			yield* form.type(input, 'be');
			yield* form.wait('300 millis');
			yield* form.type(input, 'berge');
			expect(form.draft()).toBe('berge');
			yield* form.wait('1 second');
			yield* form.expect(input).toHaveValue('berge');
			expect(form.draft()).toBe('berge');
			yield* form.wait('300 millis');
			expect(form.offered()).toEqual(['Bergen']);
		})
	));

for (const [name, close] of Object.entries({
	Escape: (form) => form.press('Escape'),
	'a save': (form) => form.submit(input),
	'the way to the next field': (form) => form.blur(input)
} satisfies Record<
	string,
	(form: Effect.Success<ReturnType<typeof fill>>) => Effect.Effect<unknown, unknown>
>))
	test(`an answer that comes after ${name} opens nothing`, () =>
		run(
			Effect.gen(function* () {
				const form = yield* fill({ takes: '1 second' });
				yield* form.focus(input);
				yield* form.type(input, 'ber');
				yield* form.wait('300 millis');
				expect(form.asked).toEqual(['ber']);
				yield* close(form);
				yield* form.wait('1 second');
				expect(form.offered()).toEqual([]);
				expect(form.draft()).toBe('ber');
			})
		));

test('the arrow asks again after Escape and marks an offer, and Enter takes it', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill();
			yield* form.focus(input);
			yield* form.type(input, 'ber');
			yield* form.wait('300 millis');
			yield* form.press('Escape');
			expect(form.offered()).toEqual([]);
			expect(form.draft()).toBe('ber');
			yield* form.press('ArrowDown');
			yield* form.wait('300 millis');
			yield* form.press('ArrowDown');
			yield* form.press('ArrowDown');
			expect(form.draft()).toBe('ber');
			yield* form.press('Enter');
			expect(form.draft()).toBe('Bern');
			expect(form.offered()).toEqual([]);
		})
	));

test('a text that comes from elsewhere closes the offers', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill();
			yield* form.focus(input);
			yield* form.type(input, 'ber');
			yield* form.wait('300 millis');
			expect(form.offered()).toHaveLength(4);
			yield* form.click(HtmlLocator.role('button', { name: 'Replace' }));
			yield* form.expect(input).toHaveValue('Paris');
			expect(form.offered()).toEqual([]);
		})
	));

test('a source that refuses leaves a plain input', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill({ refused: true });
			yield* form.focus(input);
			yield* form.type(input, 'ber');
			yield* form.wait('300 millis');
			yield* form.wait('1 second');
			expect(form.asked).toEqual(['ber']);
			expect(form.offered()).toEqual([]);
			expect(form.told()).toBe('');
			expect(form.draft()).toBe('ber');
		})
	));

test('a field that is locked offers nothing', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill({ draft: 'Bern', readOnly: true });
			expect(form.root.all(HtmlLocator.role('combobox'))).toEqual([]);
			yield* form.expect(HtmlLocator.label('City')).toHaveValue('Bern');
		})
	));

test('a person who types a name without its marks is offered the one with them', () =>
	run(
		Effect.gen(function* () {
			const form = yield* fill({ cities: ['Köln', 'Koblenz', 'Gießen'] });
			yield* form.focus(input);
			yield* form.type(input, 'koln');
			yield* form.wait('300 millis');
			expect(form.offered()).toEqual(['Köln']);
			yield* form.type(input, 'giess');
			yield* form.wait('300 millis');
			expect(form.offered()).toEqual(['Gießen']);
		})
	));

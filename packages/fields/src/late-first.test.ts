import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as TestClock from 'effect/testing/TestClock';
import { Component, UiSchema } from 'effect/ui';
import * as Schema from 'effect/Schema';
import { Html } from 'effect/ui/html';
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing';
import { TestHost } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import * as Admin from '#repo/core/internal';
import { bindField } from './bind.ts';
import { fieldTypes } from './registry.ts';
import { bookChoices } from './testing/books.ts';

const slug = bindField<unknown>(fieldTypes, {
	...Admin.fieldOf('slug', Admin.Slug({ from: 'name' })),
	isStored: true
});

const FormMessage = UiSchema.TaggedEnum({ Typed: { draft: Schema.String } });

const Form = Html.component({
	name: 'Form',
	model: Schema.Struct({ draft: Schema.String }),
	message: FormMessage
}).make({
	init: () => ({ draft: 'oak-hall' }),
	update: { Typed: (_, { draft }) => ({ draft }) },
	view: (h, { draft }) =>
		h.div.children(
			slug.input(h, {
				id: h.id('slug'),
				drafts: { slug: draft },
				onChange: (draft) => FormMessage.Typed({ draft })
			})
		)
});

const host = Layer.build(Layer.provideMerge(TestHost.layer(), TestClock.layer()));

test('the first form of a visit shows a locked slug with its button', () =>
	Effect.runPromise(
		Effect.scoped(
			Effect.gen(function* () {
				const context = yield* host;
				const { root } = yield* Effect.provideContext(
					HtmlPlay.make(Form.pipe(Component.provide(bookChoices())), {}),
					context
				);
				yield* Effect.provideContext(TestHost.settle, context);
				expect(root.all(HtmlLocator.role('textbox'))).toHaveLength(1);
				expect(root.all(HtmlLocator.role('button'))).toHaveLength(1);
			})
		)
	));

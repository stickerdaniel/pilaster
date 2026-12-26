import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { connect } from 'admin-panel/domain';
import { fieldTypes } from 'admin-panel/fields';
import { Button, Caller, mountAdmin, pagesOf, Sessions, SignIn } from 'admin-panel/ui';
import './app.css';
import { PEOPLE, SessionEnded, withToken } from './session.ts';
import { holds, Products, ShopAdmin, ShopApi } from './shop.ts';

const ShopClient = Layer.unwrap(
	Effect.map(Caller, ({ token }) =>
		ShopApi.layerClientHttp(`${location.origin}/api`).pipe(Layer.provide(withToken(token)))
	)
);

const pages = pagesOf(ShopAdmin, {
	title: 'Shop',
	fieldTypes,
	sources: connect(ShopApi).sources(Products).pipe(Layer.provide(ShopClient)),
	person: (id) => PEOPLE.find((person) => person.id === id) ?? { id, name: id },
	holds,
	account: ({ name }) => ({ name, detail: 'Shop' })
});

class OpenSession extends Command.Service<OpenSession>()('OpenSession', { args: {} }) {
	static readonly layer = this.toLayer(
		Effect.map(
			Sessions,
			({ signIn }) =>
				() =>
					signIn({ person: 'ada', token: 'ada' })
		)
	);
}

const Message = UiSchema.TaggedEnum({ Submitted: {} });

const Welcome = Html.component({
	name: 'Welcome',
	props: SignIn.props,
	model: Schema.Struct({}),
	message: Message
})
	.make({
		init: () => ({}),
		update: { Submitted: ($) => $.run(OpenSession.make({})) },
		view: (h) =>
			h.form
				.class('grid min-h-dvh place-items-center')
				.on('submit', Message.Submitted())
				.children(
					Button(h, { variant: 'default', size: 'default', props: { type: 'submit' } }).children(
						'Sign in as Ada'
					)
				)
	})
	.pipe(Component.provide(OpenSession.layer));

mountAdmin(pages, {
	root: document.getElementById('app') ?? document.body,
	signIn: Welcome,
	ended: SessionEnded
}).pipe(Layer.launch, Effect.runFork);

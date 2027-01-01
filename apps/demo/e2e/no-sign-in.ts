import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { mountAdmin, Sessions, SignIn } from '#repo/ui';
import { SessionEnded, tokenOf } from '../src/acting.ts';
import { personWith } from '../src/ChoosePerson.ts';
import { openLodge } from '../src/testing/lodge.ts';
import '../src/app.css';

class Enter extends Command.Service<Enter>()('demo/Enter') {
	static readonly layer = this.toLayer(
		Effect.map(
			Sessions,
			({ signIn }) =>
				() =>
					signIn({ person: personWith('1'), token: tokenOf('1', crypto.randomUUID()) })
		)
	);
}

const NoSignIn = Html.component({
	name: 'NoSignIn',
	props: SignIn.props,
	model: Schema.Null,
	message: UiSchema.TaggedEnum({ Entered: {} }),
	restore: false
})
	.make({
		init: ($) => $.set(null).run(Enter.make().pipe(Command.asNoop)),
		update: { Entered: ($) => $.model },
		view: (h) => h.el('template')
	})
	.pipe(Component.provide(Enter.layer));

const app = Effect.map(openLodge, ({ views }) =>
	mountAdmin(views, {
		root: document.getElementById('app') ?? document.body,
		signIn: NoSignIn,
		ended: SessionEnded
	})
);

Effect.runFork(Layer.launch(Layer.unwrap(app)));

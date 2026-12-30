import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { SignedInApp } from '../session/gate.ts';
import type { appOf } from './app.ts';

const ReadyMessage = UiSchema.TaggedEnum({ BuiltServices: {} });

export const shownWhenReady = (App: ReturnType<typeof appOf>) =>
	Html.component({
		name: 'ShownWhenReady',
		props: SignedInApp.props,
		model: Schema.Struct({ isReady: Schema.Boolean }),
		message: ReadyMessage,
		restore: false
	}).make({
		init: () => ({ isReady: false }),
		update: { BuiltServices: () => ({ isReady: true }) },
		subscriptions: () => [
			Subscription.make('ready', [], () => Stream.succeed(ReadyMessage.BuiltServices()))
		],
		view: (h, { isReady }) => (isReady ? App(h, { key: 'app', props: h.props }) : h.el('template'))
	});

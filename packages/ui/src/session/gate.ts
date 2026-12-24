import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Command, Feature, Head, Router, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { AlertDialog, DialogContent } from '../shadcn/dialog.ts';
import { Sessions } from './sessions.ts';

export class SignIn extends Feature.Service<SignIn>()('SignIn', {
	props: Schema.Struct({ person: Schema.NullOr(Schema.String) })
}) {}

export class SignedInApp extends Feature.Service<SignedInApp>()('SignedInApp', {
	props: Schema.Struct({ person: Schema.String, url: Schema.String })
}) {}

const Now = Schema.Struct({
	person: Schema.NullOr(Schema.String),
	ended: Schema.Boolean,
	turn: Schema.Int,
	url: Schema.String
});
type Now = typeof Now.Type;

export const sessionNow = Effect.gen(function* () {
	const { location } = yield* Router.Router;
	const { state } = yield* Sessions;
	const { session, ended, turn } = yield* SubscriptionRef.get(state);
	return { person: session?.person ?? null, ended, turn, url: location().url };
});

export class SignOut extends Command.Service<SignOut>()('ui/SignOut', {}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Sessions,
			({ signOut }) =>
				() =>
					signOut
		)
	);
}

const GateMessage = UiSchema.TaggedEnum({ Changed: { now: Now } });

const Asked = Schema.Struct({ person: Schema.NullOr(Schema.String), turn: Schema.Int });

const askedIn = ({ person, turn }: Now) => ({ person, turn });

const isOpen = ({ person, ended }: Now) => ended || person === null;

export const SessionGate = Html.component({
	name: 'SessionGate',
	props: Now,
	model: Schema.Struct({ now: Now, asked: Asked }),
	message: GateMessage,
	restore: false
}).make({
	init: ({ props }) => ({ now: props, asked: askedIn(props) }),
	update: {
		Changed: ($, { now }) => ({
			now,
			asked: isOpen(now) ? askedIn(now) : $.model.asked
		})
	},
	subscriptions: () => [
		Subscription.make('session', [], () =>
			Stream.unwrap(
				Effect.map(Sessions, ({ state }) =>
					Stream.mapEffect(SubscriptionRef.changes(state), () =>
						Effect.map(sessionNow, (now) => GateMessage.Changed({ now }))
					)
				)
			)
		)
	],
	head: ({ model: { now } }) => (now.person !== null ? [] : [Head.title('Sign in')]),
	view: (h, { now, asked }) => {
		const { person, url } = now;
		return h.div.class('contents').children(
			person !== null &&
				SignedInApp.render(h, {
					key: person,
					props: { person, url },
					fallback: () => h.el('template')
				}),
			AlertDialog(h, {
				key: 'sign-in',
				props: { open: isOpen(now), forceRenderBackdrop: true },
				onEmit: {
					RequestedOpen: () => undefined,
					RequestedClose: () => undefined,
					Settled: () => undefined
				},
				view: (dialog) =>
					DialogContent(h, dialog, { shape: 'dialog', class: 'gap-6 p-6' }).children(
						h.div
							.class('flex flex-col gap-2')
							.children(
								dialog
									.title(h.h2.class('text-base font-medium'))
									.children(asked.person === null ? 'Sign in' : 'Your session has ended'),
								dialog
									.description(h.p.class('text-pretty text-muted-foreground'))
									.children(
										asked.person === null
											? 'Sign in to open the admin.'
											: 'Sign in again to go on where you left off. If somebody else signs in, what you typed is discarded.'
									)
							),
						SignIn.render(h, {
							key: `sign-in-${asked.turn}`,
							props: { person: asked.person },
							fallback: () => h.el('template')
						})
					)
			})
		);
	}
});

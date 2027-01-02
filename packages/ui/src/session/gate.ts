import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { Command, Feature, Head, Query, Router, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { AlertDialog, cn, SurfaceContent } from '#repo/components/internal';
import { Kept, keptBy } from '../pages/person-store.ts';
import { Logo, LogoSource } from '../logo.ts';
import { keptFolded } from '../pages/record-lists.ts';
import { Presence } from '../resource/here.ts';
import { keptSidebar } from '../shell.ts';
import { idIn } from './person.ts';
import { Sessions, SignInTexts } from './sessions.ts';

export class SignIn extends Feature.Service<SignIn>()('SignIn', {
	props: Schema.Struct({ person: Schema.NullOr(Schema.String) })
}) {}

export class SignedInApp extends Feature.Service<SignedInApp>()('SignedInApp', {
	props: Schema.Struct({
		person: Schema.String,
		url: Schema.String,
		index: Schema.Int,
		sidebar: Schema.Boolean,
		folded: Schema.Array(Schema.String),
		kept: Kept
	})
}) {}

const Now = Schema.Struct({
	person: Schema.NullOr(Schema.String),
	ended: Schema.Boolean,
	turn: Schema.Int,
	url: Schema.String,
	index: Schema.Int,
	sidebar: Schema.Boolean,
	folded: Schema.Array(Schema.String),
	kept: Kept,
	texts: SignInTexts,
	logo: Schema.UndefinedOr(LogoSource)
});
type Now = typeof Now.Type;

export const sessionNow = Effect.gen(function* () {
	const { location } = yield* Router.Router;
	const { state, texts, logo } = yield* Sessions;
	const { session, ended, turn } = yield* SubscriptionRef.get(state);
	const { url, index } = location();
	const sidebar = yield* keptSidebar;
	const folded = yield* keptFolded;
	const person = session?.person ?? null;
	const kept = person === null ? {} : yield* keptBy(idIn(person));
	return { person, ended, turn, url, index, sidebar, folded, kept, texts, logo };
});

export class SignOut extends Command.Service<SignOut>()('ui/SignOut', {
	args: { person: Schema.String }
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Effect.all([Sessions, Presence]),
			([{ signOut }, { leave }]) =>
				({ person }) =>
					Effect.andThen(leave, signOut(idIn(person)))
		)
	);
}

const returns = Stream.callback<void>((queue) =>
	Effect.flatMap(Query.Visibility, ({ subscribe }) =>
		Effect.acquireRelease(
			Effect.sync(() =>
				subscribe((visible) => {
					if (visible) Queue.offerUnsafe(queue, undefined);
				})
			),
			(release) => Effect.sync(release)
		)
	)
);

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
		Subscription.make('store', [], () =>
			Stream.unwrap(
				Effect.map(Sessions, ({ followStore }) =>
					Stream.drain(Stream.mapEffect(returns, () => followStore))
				)
			)
		),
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
	head: ({ model: { now } }) => (now.person !== null ? [] : [Head.title(now.texts.first.title)]),
	view: (h, { now, asked }) => {
		const { person, url, index, sidebar, folded, kept, texts, logo } = now;
		const { title, text } = asked.person === null ? texts.first : texts.ended;
		return h.div.class('contents').children(
			person !== null &&
				SignedInApp.render(h, {
					key: idIn(person),
					props: { person, url, index, sidebar, folded, kept },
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
					SurfaceContent(h, dialog, { shape: 'dialog', class: 'gap-6 p-6' }).children(
						h.div
							.class('flex flex-col gap-2')
							.children(
								logo !== undefined &&
									Logo(
										h,
										logo,
										cn('mb-2 size-8', typeof logo !== 'string' && '-ml-0.5 stroke-[1.5]')
									),
								dialog.title(h.h2.class('text-base font-medium wrap-anywhere')).children(title),
								Boolean(text) &&
									dialog.description(h.p.class('text-pretty text-muted-foreground')).children(text)
							),
						SignIn.render(h, {
							key: `sign-in-${asked.turn}`,
							props: { person: asked.person && idIn(asked.person) },
							fallback: () => h.el('template')
						})
					)
			})
		);
	}
});

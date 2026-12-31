import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import { Command, Component, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { failedToast, successToast, ToastProvider, undoToast } from '#repo/components/internal';
import { SavedView, TeamView } from '#repo/core/internal';
import { REMOVED } from '../cells/cells.ts';
import { ReadPulse } from '../resource/panel-queries.ts';
import { OPENED_VIEWS, TEAM, VIEWS } from './late-views.ts';
import { Choice, Kept, REMOVES } from './person-store.ts';
import { whyNot, whyNotShared } from './view-bar.ts';
import { DropView, KeepView, Sent, viewSends } from './view-sending.ts';
import { Shared, ShareView, UnshareView, viewShares } from './view-sharing.ts';
import {
	AnyView,
	isTeam,
	keyOf,
	removalIn,
	savedOf,
	settledIn,
	teamIn,
	viewsIn
} from './view-store.ts';

const Chose = { key: Schema.String, choice: Schema.NullOr(Choice) };
const ASKED = { _tag: 'Chose', key: REMOVES, choice: null } as const;

const ReadMessage = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	Read: {
		list: Schema.Array(SavedView),
		team: Schema.UndefinedOr(Schema.Array(TeamView)),
		asked: Schema.Number
	}
});

const Told = Schema.UndefinedOr(
	Schema.NullOr(
		Schema.Struct({
			views: Schema.Array(SavedView),
			team: Schema.UndefinedOr(Schema.Array(TeamView)),
			asked: Schema.Number
		})
	)
);

export const ViewsRead = Html.component({
	name: 'ViewsRead',
	props: Schema.Struct({ stored: Kept, asks: Schema.Boolean, told: Told }),
	model: Schema.Struct({ phone: Schema.NullOr(Schema.Boolean), came: Schema.Boolean }),
	message: ReadMessage,
	events: UiSchema.TaggedEnum({ Chose }),
	queries: {
		pulse: {
			query: ReadPulse,
			args: ({ model: { phone, came }, props: { asks, told } }) =>
				told === undefined && (asks || phone === false || (phone && !came))
					? { awaited: null, desk: true }
					: undefined
		}
	},
	restore: false
}).make({
	init: () => ({ phone: null, came: false }),
	update: {
		ChangedPhone: ($, { phone }) => $.evolve({ phone: () => phone }),
		Read: ($, { list, team, asked }) => {
			const { stored } = $.props;
			const news = (key: typeof VIEWS | typeof TEAM, told: unknown, held: unknown) =>
				asked >= settledIn(stored, key) && JSON.stringify(told) !== JSON.stringify(held)
					? [{ _tag: 'Chose' as const, key, choice: { list: told, at: asked } }]
					: [];
			return $.evolve({ came: () => true }).emit(
				...news(VIEWS, list, viewsIn(stored)),
				...(team ? news(TEAM, team, teamIn(stored)) : [])
			);
		}
	},
	subscriptions: ({ props: { told }, queries: { pulse } }) => {
		const { desk, team, asked } = Option.getOrUndefined(AsyncResult.value(pulse)) ?? {};
		const answer =
			told ??
			(desk && asked !== undefined ? { views: desk.views, team: team?.views, asked } : null);
		return [
			HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
				ReadMessage.ChangedPhone({ phone })
			),
			answer &&
				Subscription.make('views', answer.asked, () =>
					Stream.make(
						ReadMessage.Read({ list: answer.views, team: answer.team, asked: answer.asked })
					)
				)
		];
	},
	view: (h) => h.el('template')
});

const KeeperMessage = UiSchema.TaggedEnum({
	Chose,
	Asked: { view: AnyView },
	Dropped: { view: SavedView, sent: Sent },
	DroppedForAll: { view: TeamView, sent: Shared },
	PressedUndo: {},
	Restored: { view: SavedView, sent: Sent },
	RestoredForAll: { view: TeamView, sent: Shared }
});

export const ViewsKept = Html.component({
	name: 'ViewsKept',
	props: Schema.Struct({
		person: Schema.String,
		stored: Kept,
		asks: Schema.Boolean,
		told: Told,
		restores: Schema.Int
	}),
	model: Schema.Struct({ removed: Schema.NullOr(AnyView) }),
	message: KeeperMessage,
	events: UiSchema.TaggedEnum({ Chose, Removed: {} }),
	restore: false
})
	.make({
		init: () => ({ removed: null }),
		onPropsChange: ({ stored, restores }, previous) => {
			if (restores !== previous.restores) return KeeperMessage.PressedUndo();
			const [view, before] = [removalIn(stored), removalIn(previous.stored)];
			return view && view.id !== before?.id ? KeeperMessage.Asked({ view }) : undefined;
		},
		update: {
			Chose: ($, chosen) => $.emit(chosen),
			Asked: ($, { view }) =>
				$.run(
					isTeam(view)
						? UnshareView.make({
								team: teamIn($.props.stored) ?? [],
								view: savedOf(view),
								replaces: view.version
							}).pipe(Command.map((sent) => KeeperMessage.DroppedForAll({ view, sent })))
						: DropView.make({ person: $.props.person, id: view.id }).pipe(
								Command.map((sent) => KeeperMessage.Dropped({ view, sent }))
							)
				),
			DroppedForAll: ($, { view, sent }) => {
				const isTold = sent._tag === 'Done' || sent._tag === 'Changed';
				const next = $.emit(
					...(isTold
						? [{ _tag: 'Chose' as const, key: TEAM, choice: { list: sent.team, at: sent.at } }]
						: []),
					ASKED
				);
				if (sent._tag !== 'Done')
					return next.send(
						ToastProvider,
						failedToast(`view ${view.id}`, `${view.name} was not removed`, whyNotShared(sent))
					);
				return next
					.set({ removed: view })
					.emit(
						{ _tag: 'Chose', key: OPENED_VIEWS, choice: { [keyOf(view)]: undefined } },
						{ _tag: 'Removed' }
					)
					.send(ToastProvider, undoToast(String(REMOVED), `${view.name} removed for everybody`));
			},
			Dropped: ($, { view, sent }) => {
				if (sent._tag !== 'Done')
					return $.emit(ASKED).send(
						ToastProvider,
						failedToast(`view ${view.id}`, `${view.name} was not removed`, whyNot(sent))
					);
				const { list, at } = sent;
				return $.set({ removed: view })
					.emit({ _tag: 'Chose', key: VIEWS, choice: { list, at } }, ASKED, { _tag: 'Removed' })
					.send(ToastProvider, undoToast(String(REMOVED), `${view.name} removed`));
			},
			PressedUndo: ($) => {
				const { removed: view } = $.model;
				if (!view) return $.model;
				if (isTeam(view))
					return $.set({ removed: null }).run(
						ShareView.make({
							team: teamIn($.props.stored) ?? [],
							view: savedOf(view),
							replaces: null
						}).pipe(Command.map((sent) => KeeperMessage.RestoredForAll({ view, sent })))
					);
				const { id, resource, lens, name, ...content } = view;
				return $.set({ removed: null }).run(
					KeepView.make({
						person: $.props.person,
						id,
						resource,
						lens,
						name,
						content,
						isNew: true
					}).pipe(Command.map((sent) => KeeperMessage.Restored({ view, sent })))
				);
			},
			RestoredForAll: ($, { view, sent }) => {
				if (sent._tag === 'Refused' || sent._tag === 'Unanswered')
					return $.set({ removed: view })
						.emit({ _tag: 'Removed' })
						.send(
							ToastProvider,
							undoToast(String(REMOVED), `${view.name} is still removed. ${whyNotShared(sent)}`)
						);
				return $.emit({
					_tag: 'Chose',
					key: TEAM,
					choice: { list: sent.team, at: sent.at }
				}).send(ToastProvider, successToast(String(REMOVED), `${view.name} is back`));
			},
			Restored: ($, { view, sent }) => {
				if (sent._tag !== 'Done')
					return $.set({ removed: view })
						.emit({ _tag: 'Removed' })
						.send(
							ToastProvider,
							undoToast(String(REMOVED), `${view.name} is still removed. ${whyNot(sent)}`)
						);
				const { list, at } = sent;
				return $.emit({ _tag: 'Chose', key: VIEWS, choice: { list, at } }).send(
					ToastProvider,
					successToast(String(REMOVED), `${view.name} is back`)
				);
			}
		},
		view: (h) => {
			const { stored, asks, told } = h.props;
			return ViewsRead(h, {
				key: 'read',
				props: { stored, asks, told },
				onEmit: (chosen) => chosen
			});
		}
	})
	.pipe(Component.provide(Layer.merge(viewSends, viewShares)));

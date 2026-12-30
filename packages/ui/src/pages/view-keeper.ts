import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import { Command, Component, Subscription, UiSchema } from 'effect/ui';
import { Html, HtmlSubscription } from 'effect/ui/html';
import { failedToast, successToast, ToastProvider, undoToast } from '#repo/components/internal';
import { SavedView } from '#repo/core/internal';
import { REMOVED } from '../cells/cells.ts';
import { ReadPulse } from '../resource/panel-queries.ts';
import { VIEWS } from './late-views.ts';
import { Choice, Kept } from './person-store.ts';
import { TAB, whyNot } from './view-bar.ts';
import { DropView, KeepView, Sent, viewSends } from './view-sending.ts';
import { removalIn, settledIn, viewsIn } from './view-store.ts';

const Chose = { key: Schema.String, choice: Choice };

const ReadMessage = UiSchema.TaggedEnum({
	ChangedPhone: { phone: Schema.Boolean },
	Read: { list: Schema.Array(SavedView), asked: Schema.Number }
});

const Told = Schema.UndefinedOr(
	Schema.NullOr(Schema.Struct({ views: Schema.Array(SavedView), asked: Schema.Number }))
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
		Read: ($, { list, asked }) => {
			const { stored } = $.props;
			const next = $.evolve({ came: () => true });
			const isOld = asked < settledIn(stored);
			return isOld || JSON.stringify(list) === JSON.stringify(viewsIn(stored))
				? next
				: next.emit({ _tag: 'Chose', key: VIEWS, choice: { list, at: asked } });
		}
	},
	subscriptions: ({ props: { told }, queries: { pulse } }) => {
		const { desk, asked } = Option.getOrUndefined(AsyncResult.value(pulse)) ?? {};
		const answer = told ?? (desk && asked !== undefined ? { views: desk.views, asked } : null);
		return [
			HtmlSubscription.onMediaQuery('(width < 48rem)', (phone) =>
				ReadMessage.ChangedPhone({ phone })
			),
			answer &&
				Subscription.make('views', answer.asked, () =>
					Stream.make(ReadMessage.Read({ list: answer.views, asked: answer.asked }))
				)
		];
	},
	view: (h) => h.el('template')
});

const KeeperMessage = UiSchema.TaggedEnum({
	Chose,
	Asked: { view: SavedView },
	Dropped: { view: SavedView, sent: Sent },
	PressedUndo: {},
	Restored: { view: SavedView, sent: Sent }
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
	model: Schema.Struct({ removed: Schema.NullOr(SavedView) }),
	message: KeeperMessage,
	events: UiSchema.TaggedEnum({ Chose, Removed: {} }),
	restore: false
})
	.make({
		init: () => ({ removed: null }),
		onPropsChange: ({ stored, restores }, previous) => {
			if (restores !== previous.restores) return KeeperMessage.PressedUndo();
			const [removal, before] = [removalIn(stored), removalIn(previous.stored)];
			return removal && removal.id !== before?.id && removal.tab === TAB
				? KeeperMessage.Asked({ view: removal.view })
				: undefined;
		},
		update: {
			Chose: ($, chosen) => $.emit(chosen),
			Asked: ($, { view }) =>
				$.run(
					DropView.make({ person: $.props.person, id: view.id }).pipe(
						Command.map((sent) => KeeperMessage.Dropped({ view, sent }))
					)
				),
			Dropped: ($, { view, sent }) => {
				if (sent._tag !== 'Done')
					return $.emit({ _tag: 'Chose', key: VIEWS, choice: { removes: undefined } }).send(
						ToastProvider,
						failedToast(`view ${view.id}`, `${view.name} was not removed`, whyNot(sent))
					);
				const { list, at } = sent;
				return $.set({ removed: view })
					.emit(
						{ _tag: 'Chose', key: VIEWS, choice: { list, at, removes: undefined } },
						{ _tag: 'Removed' }
					)
					.send(ToastProvider, undoToast(String(REMOVED), `${view.name} removed`));
			},
			PressedUndo: ($) => {
				const { removed: view } = $.model;
				if (!view) return $.model;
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
	.pipe(Component.provide(viewSends));

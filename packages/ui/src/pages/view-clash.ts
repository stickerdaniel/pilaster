import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, cn } from '#repo/components/internal';
import { TeamView } from '#repo/core/internal';
import { Run } from '../action/run.ts';
import { Surface } from '../action/surface.ts';
import { FocusInput } from '../focus-in-form.ts';
import { TEAM } from './late-views.ts';
import { pairsIn } from './pair-list.ts';
import { Arranged, whyNotShared } from './view-bar.ts';
import { Line, mergedWith, Whole } from './view-merge.ts';
import { Content } from './view-sending.ts';
import { Shared, ShareView } from './view-sharing.ts';
import { keyOf, savedOf } from './view-store.ts';
import { lostText, momentOf, nameOf, whoText } from './view-words.ts';

const ClashMessage = UiSchema.TaggedEnum({
	Opened: {},
	ChangedView: {},
	Ticked: { key: Schema.String },
	TickedAll: {},
	Submitted: {},
	WaitedForAnswer: {},
	Answered: { content: Content, sent: Shared },
	AskedForNew: {},
	Closed: {},
	Released: {},
	Settled: {}
});

const ClashEvents = UiSchema.TaggedEnum({
	Kept: Arranged,
	Told: Arranged,
	AskedForNew: {},
	Closed: {},
	Released: {},
	Settled: {}
});

const Body = Html.ref('ViewClash', 'div');
const GRID =
	'grid-cols-[34px_minmax(0,86fr)_minmax(0,94fr)_minmax(0,106fr)] md:grid-cols-[38px_minmax(0,122fr)_minmax(0,128fr)_minmax(0,150fr)]';
const AGAIN = 'The view has changed again, nothing is saved yet.';
const GONE = 'The team no longer has it. Your filters are still set.';

const minesIn = (lines: readonly Line[]) =>
	lines.flatMap(({ key, isMine }) => (isMine ? [key] : []));
const boxOf = (key: string) => `box ${key}`;

export const ViewClash = Html.component({
	name: 'ViewClash',
	props: Schema.Struct({
		open: Schema.Boolean,
		view: Schema.NullOr(TeamView),
		team: Schema.Array(TeamView),
		saved: Schema.NullOr(Whole),
		mine: Schema.NullOr(Whole),
		lines: Schema.Array(Line)
	}),
	model: Schema.Struct({
		taken: Schema.Array(Schema.String),
		again: Schema.Boolean,
		late: Schema.Boolean,
		run: Run
	}),
	message: ClashMessage,
	events: ClashEvents,
	restore: false
}).make({
	init: ({ props: { lines } }) => ({
		taken: minesIn(lines),
		again: false,
		late: false,
		run: Run.Idle()
	}),
	onPropsChange: ({ open, view }, previous) =>
		open && view?.version !== previous.view?.version ? ClashMessage.ChangedView() : undefined,
	update: ($, message) => {
		const { model, props } = $;
		return ClashMessage.match(message, {
			Opened: () => {
				const [first] = props.lines.filter(({ key }) => model.taken.includes(key));
				return first
					? $.run(FocusInput.make({ ref: Body, id: boxOf(first.key) }).pipe(Command.asNoop))
					: model;
			},
			ChangedView: () =>
				$.evolve({ taken: () => minesIn(props.lines), again: () => true, run: () => Run.Idle() }),
			Ticked: ({ key }) =>
				$.evolve({
					taken: (taken) =>
						taken.includes(key) ? taken.filter((each) => each !== key) : [...taken, key]
				}),
			TickedAll: () =>
				$.evolve({
					taken: (taken) => (taken.length === 0 ? props.lines.map(({ key }) => key) : [])
				}),
			Submitted: () => {
				const { view, saved, mine, team, lines } = props;
				if (!view || !saved || !mine || model.run._tag === 'Sending') return model;
				const taken = lines.flatMap(({ key }) => (model.taken.includes(key) ? [key] : []));
				if (taken.length === 0) return model;
				const content = mergedWith(saved, mine, taken);
				return $.evolve({ late: () => false, run: () => Run.Sending() }).run(
					ShareView.make({
						team,
						view: { ...savedOf(view), ...content },
						replaces: view.version
					}).pipe(Command.map((sent) => ClashMessage.Answered({ content, sent })))
				);
			},
			WaitedForAnswer: () => $.evolve({ late: () => true }),
			Answered: ({ content, sent }) => {
				if (sent._tag === 'Unanswered') return $.evolve({ run: () => Run.Unanswered() });
				if (sent._tag === 'Refused')
					return $.evolve({
						run: () => Run.Lacking({ title: 'The view is not saved', reason: whyNotShared(sent) })
					});
				const choices = { [TEAM]: { list: sent.team, at: sent.at } };
				const next = $.evolve({ run: () => Run.Idle() });
				return sent._tag === 'Done'
					? next.emit(
							ClashEvents.Kept({ id: props.view && keyOf(props.view), choices, shows: content })
						)
					: next.emit(ClashEvents.Told({ id: null, choices, shows: null }));
			},
			AskedForNew: () => $.emit(ClashEvents.AskedForNew()),
			Closed: () => $.emit(ClashEvents.Closed()),
			Released: () => $.emit(ClashEvents.Released()),
			Settled: () => $.emit(ClashEvents.Settled())
		});
	},
	subscriptions: ({ model: { run, late } }) => [
		run._tag === 'Sending' &&
			!late &&
			Subscription.make('late', [], () =>
				Stream.fromEffect(Effect.as(Effect.sleep('5 seconds'), ClashMessage.WaitedForAnswer()))
			)
	],
	view: (h, { taken, again, late, run }) => {
		const { open, view, lines } = h.props;
		const busy = run._tag === 'Sending';
		const by = view ? nameOf(view) : '';
		const pairs = pairsIn(h, { grid: GRID, titles: ['Setting', by, 'You'] });
		const ticked = lines.filter(({ key }) => taken.includes(key));
		const count = ticked.length;
		const newOne = Button(h, {
			variant: view ? 'outline' : 'default',
			size: 'default',
			props: { type: 'button', disabled: busy },
			onPress: ClashMessage.AskedForNew()
		}).children('Save as new');
		return Surface(h, {
			props: {
				open,
				shape: 'dialog',
				docks: false,
				wide: false,
				framed: false,
				nested: false,
				title: view
					? `${by} changed this view ${momentOf(view)}`
					: 'Somebody removed this view meanwhile',
				text: view ? whoText(lines, by) : GONE,
				answered: view === null,
				submit: `Replace ${count} ${count === 1 ? 'value' : 'values'}`,
				keeps: false,
				dismiss: 'Cancel',
				danger: false,
				dirty: false,
				late,
				waits: false,
				holds: count === 0,
				roomy: true,
				offers: true,
				who: null,
				run
			},
			onEmit: {
				Placed: () => ClashMessage.Opened(),
				Asked: () => undefined,
				Submitted: () => ClashMessage.Submitted(),
				Closed: () => ClashMessage.Closed(),
				Released: () => ClashMessage.Released(),
				Settled: () => ClashMessage.Settled()
			},
			slots: {
				status: [],
				bar: [],
				copy: [newOne],
				body: view
					? [
							h.div.ref(Body).children(
								pairs.list(
									lines.length > 1 && {
										state: count === 0 ? 'none' : count === lines.length ? 'ticked' : 'some',
										closed: busy,
										press: ClashMessage.TickedAll()
									},
									lines.map(({ key, title, theirs, mine }) => {
										const isTicked = taken.includes(key);
										return pairs.row({
											key,
											title,
											box: {
												id: boxOf(key),
												state: isTicked ? 'ticked' : 'none',
												closed: busy,
												press: ClashMessage.Ticked({ key })
											},
											now: theirs,
											next: [
												pairs.said(),
												h.span.class(isTicked ? '' : 'text-muted-foreground').children(mine)
											]
										});
									})
								)
							)
						]
					: [],
				aside: [
					h.p
						.class(
							cn(
								'min-w-0 text-pretty text-muted-foreground',
								view ? 'basis-full' : 'max-md:basis-full'
							)
						)
						.attr('role', 'status')
						.children(
							again && h.span.class('font-medium text-foreground').children(`${AGAIN} `),
							view ? lostText(lines, taken, by) : 'You will choose who sees the new view.'
						)
				]
			}
		});
	}
});

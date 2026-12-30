import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Checkbox, cn, Field, Input, noteOf } from '#repo/components/internal';
import { LONGEST_NAME, TeamView } from '#repo/core/internal';
import { Run } from '../action/run.ts';
import { Surface } from '../action/surface.ts';
import { FocusInput } from '../focus.ts';
import { TEAM, VIEWS } from './late-views.ts';
import { Arranged, whyNot, whyNotShared } from './view-bar.ts';
import { Content, isTwin, KeepView, Sent } from './view-sending.ts';
import { Shared, ShareView } from './view-sharing.ts';
import { savedOf } from './view-store.ts';
import { nameOf } from './view-words.ts';

const DialogMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Ticked: { forAll: Schema.Boolean },
	Submitted: {},
	WaitedForAnswer: {},
	Answered: { sent: Sent },
	AnsweredForAll: { sent: Shared },
	Closed: {},
	Released: {},
	Settled: {}
});

const DialogEvents = UiSchema.TaggedEnum({
	Kept: Arranged,
	Closed: {},
	Released: {},
	Settled: {}
});

const Body = Html.ref('ViewDialog', 'div');
const NAME = 'view-name';
const BOX = 'view-for-all';

const mistakeIn = (name: string) =>
	name === ''
		? 'Enter a name.'
		: name.length > LONGEST_NAME
			? `A name has at most ${LONGEST_NAME} characters.`
			: undefined;

export const ViewDialog = Html.component({
	name: 'ViewDialog',
	props: Schema.Struct({
		open: Schema.Boolean,
		person: Schema.String,
		id: Schema.String,
		name: Schema.String,
		resource: Schema.String,
		lens: Schema.UndefinedOr(Schema.String),
		title: Schema.String,
		content: Schema.NullOr(Content),
		shares: Schema.NullOr(Content),
		renames: Schema.NullOr(TeamView),
		team: Schema.Array(TeamView),
		keeps: Schema.String
	}),
	model: Schema.Struct({
		name: Schema.String,
		forAll: Schema.Boolean,
		renames: Schema.NullOr(TeamView),
		mistake: Schema.UndefinedOr(Schema.String),
		late: Schema.Boolean,
		run: Run
	}),
	message: DialogMessage,
	events: DialogEvents,
	restore: false
}).make({
	init: ({ props: { name, renames } }) => ({
		name,
		forAll: false,
		renames,
		mistake: undefined,
		late: false,
		run: Run.Idle()
	}),
	update: ($, message) => {
		const { props, model } = $;
		const focusName = FocusInput.make({ ref: Body, id: NAME }).pipe(Command.asNoop);
		const shareAs = (name: string, renames: TeamView | null) => {
			const { id, resource, lens, shares, team } = props;
			const view = renames
				? { ...savedOf(renames), name }
				: shares && { ...shares, id, resource, ...(lens !== undefined && { lens }), name };
			if (!view) return $.model;
			if (team.some((other) => isTwin(view, other)))
				return $.evolve({
					mistake: () => 'The team has another view of this name.',
					run: () => Run.Idle()
				}).run(focusName);
			return $.evolve({ late: () => false, renames: () => renames, run: () => Run.Sending() }).run(
				ShareView.make({ team, view, replaces: renames && renames.version }).pipe(
					Command.map((sent) => DialogMessage.AnsweredForAll({ sent }))
				)
			);
		};
		const lacking = (reason: string) =>
			$.evolve({ run: () => Run.Lacking({ title: 'The view is not saved', reason }) });
		return DialogMessage.match(message, {
			Typed: ({ text }) =>
				$.evolve({
					name: () => text,
					mistake: () => undefined,
					run: (run) => (run._tag === 'Lacking' ? Run.Idle() : run)
				}),
			Ticked: ({ forAll }) => $.evolve({ forAll: () => forAll, mistake: () => undefined }),
			Submitted: () => {
				if (model.run._tag === 'Sending') return model;
				const name = model.name.trim();
				const mistake = mistakeIn(name);
				if (mistake !== undefined)
					return $.evolve({ mistake: () => mistake, run: () => Run.Idle() }).run(focusName);
				if (model.forAll || model.renames) return shareAs(name, model.renames);
				const { person, id, resource, lens, content } = props;
				return $.evolve({ late: () => false, run: () => Run.Sending() }).run(
					KeepView.make({
						person,
						id,
						resource,
						lens,
						name,
						content,
						isNew: content !== null
					}).pipe(Command.map((sent) => DialogMessage.Answered({ sent })))
				);
			},
			WaitedForAnswer: () => $.evolve({ late: () => true }),
			Answered: ({ sent }) => {
				if (sent._tag === 'Done')
					return $.evolve({ run: () => Run.Idle() }).emit(
						DialogEvents.Kept({
							id: props.id,
							choices: { [VIEWS]: { list: sent.list, at: sent.at } },
							shows: null
						})
					);
				if (sent._tag === 'Taken')
					return $.evolve({ mistake: () => whyNot(sent), run: () => Run.Idle() }).run(focusName);
				if (sent._tag === 'Unanswered') return $.evolve({ run: () => Run.Unanswered() });
				return lacking(whyNot(sent));
			},
			AnsweredForAll: ({ sent }) => {
				if (sent._tag === 'Unanswered') return $.evolve({ run: () => Run.Unanswered() });
				if (sent._tag === 'Refused') return lacking(whyNotShared(sent));
				if (sent._tag === 'Done')
					return $.evolve({ run: () => Run.Idle() }).emit(
						DialogEvents.Kept({
							id: `team.${props.id}`,
							choices: { [TEAM]: { list: sent.team, at: sent.at } },
							shows: null
						})
					);
				const { view } = sent;
				const { renames } = model;
				if (!view || !renames) return lacking(whyNotShared(sent));
				const name = model.name.trim();
				return view.name === renames.name || view.name === name
					? shareAs(name, view)
					: $.evolve({
							renames: () => view,
							mistake: () =>
								`${nameOf(view)} has named it "${view.name}". Press "Rename" again to replace that name.`,
							run: () => Run.Idle()
						}).run(focusName);
			},
			Closed: () => $.emit(DialogEvents.Closed()),
			Released: () => $.emit(DialogEvents.Released()),
			Settled: () => $.emit(DialogEvents.Settled())
		});
	},
	subscriptions: ({ model: { run, late } }) => [
		run._tag === 'Sending' &&
			!late &&
			Subscription.make('late', [], () =>
				Stream.fromEffect(Effect.as(Effect.sleep('5 seconds'), DialogMessage.WaitedForAnswer()))
			)
	],
	view: (h, { name, forAll, renames, mistake, late, run }) => {
		const { open, title, content, shares, keeps } = h.props;
		const muted = 'text-pretty text-muted-foreground';
		return Surface(h, {
			props: {
				open,
				shape: 'dialog',
				docks: false,
				wide: false,
				framed: false,
				nested: false,
				title: content ? 'Save view' : 'Rename view',
				text: '',
				answered: false,
				submit: content ? 'Save view' : 'Rename',
				keeps: false,
				dismiss: 'Cancel',
				danger: false,
				dirty: name.trim() !== h.props.name || forAll,
				late,
				waits: false,
				who: null,
				run
			},
			onEmit: {
				Placed: () => undefined,
				Asked: () => undefined,
				Submitted: () => DialogMessage.Submitted(),
				Closed: () => DialogMessage.Closed(),
				Released: () => DialogMessage.Released(),
				Settled: () => DialogMessage.Settled()
			},
			slots: {
				status: [],
				bar: [],
				aside: [],
				copy: [],
				body: [
					h.div
						.ref(Body)
						.class('flex flex-col gap-4')
						.children(
							Field(
								h,
								{ id: NAME, label: 'Name', error: mistake },
								Input(h, {
									class: 'max-md:h-10',
									props: { value: name },
									onUpdate: ({ value }) => DialogMessage.Typed({ text: value })
								}).attrs({
									id: NAME,
									autocomplete: 'off',
									readonly: run._tag === 'Sending' ? '' : undefined,
									'aria-invalid': mistake === undefined ? undefined : 'true',
									'aria-describedby': mistake === undefined ? undefined : noteOf(NAME)
								})
							),
							content && h.p.class(muted).children(keeps),
							shares
								? h.div.class('rounded-md border px-3 py-2').children(
										Checkbox(h, {
											id: BOX,
											label: `For everybody who can open ${title}`,
											class: 'min-h-7 w-full',
											checked: forAll,
											readonly: run._tag === 'Sending',
											describedBy: `${BOX}-note`,
											onToggle: ({ checked }) => DialogMessage.Ticked({ forAll: checked })
										}),
										h.p
											.id(`${BOX}-note`)
											.class(cn(muted, 'pl-6'))
											.children(
												shares.search === ''
													? 'They will also see what you filter by.'
													: 'They will also see the words you searched for.'
											)
									)
								: h.p
										.class(muted)
										.children(renames ? 'The team will see the new name.' : 'Only you will see it.')
						)
				]
			}
		});
	}
});

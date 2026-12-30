import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Command, Subscription, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Field, Input, noteOf } from '#repo/components/internal';
import { LONGEST_NAME } from '#repo/core/internal';
import { Run } from '../action/run.ts';
import { Surface } from '../action/surface.ts';
import { FocusInput } from '../focus.ts';
import { Choice } from './person-store.ts';
import { whyNot } from './view-bar.ts';
import { Content, KeepView, Sent } from './view-sending.ts';

const DialogMessage = UiSchema.TaggedEnum({
	Typed: { text: Schema.String },
	Submitted: {},
	WaitedForAnswer: {},
	Answered: { sent: Sent },
	Closed: {},
	Released: {},
	Settled: {}
});

const DialogEvents = UiSchema.TaggedEnum({
	Kept: { id: Schema.String, choice: Choice },
	Closed: {},
	Released: {},
	Settled: {}
});

const Body = Html.ref('ViewDialog', 'div');
const NAME = 'view-name';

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
		content: Schema.NullOr(Content),
		keeps: Schema.String
	}),
	model: Schema.Struct({
		name: Schema.String,
		mistake: Schema.UndefinedOr(Schema.String),
		late: Schema.Boolean,
		run: Run
	}),
	message: DialogMessage,
	events: DialogEvents,
	restore: false
}).make({
	init: ({ props: { name } }) => ({
		name,
		mistake: undefined,
		late: false,
		run: Run.Idle()
	}),
	update: ($, message) => {
		const { props, model } = $;
		const focusName = FocusInput.make({ ref: Body, id: NAME }).pipe(Command.asNoop);
		return DialogMessage.match(message, {
			Typed: ({ text }) =>
				$.evolve({
					name: () => text,
					mistake: () => undefined,
					run: (run) => (run._tag === 'Lacking' ? Run.Idle() : run)
				}),
			Submitted: () => {
				if (model.run._tag === 'Sending') return model;
				const name = model.name.trim();
				const mistake = mistakeIn(name);
				if (mistake !== undefined)
					return $.evolve({ mistake: () => mistake, run: () => Run.Idle() }).run(focusName);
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
						DialogEvents.Kept({ id: props.id, choice: { list: sent.list, at: sent.at } })
					);
				if (sent._tag === 'Taken')
					return $.evolve({ mistake: () => whyNot(sent), run: () => Run.Idle() }).run(focusName);
				if (sent._tag === 'Unanswered') return $.evolve({ run: () => Run.Unanswered() });
				return $.evolve({
					run: () => Run.Lacking({ title: 'The view is not saved', reason: whyNot(sent) })
				});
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
	view: (h, { name, mistake, late, run }) => {
		const { open, content, keeps } = h.props;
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
				dirty: name.trim() !== h.props.name,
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
							h.p.class(muted).children('Only you will see it.')
						)
				]
			}
		});
	}
});

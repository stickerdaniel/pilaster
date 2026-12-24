import * as Schema from 'effect/Schema';
import { refusalText, shapeFor } from '#repo/core';
import { Command, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Field, noteOf, Run, successToast, Surface, Textarea, ToastProvider } from '#repo/ui';
import { DemoAdmin } from '../admin.ts';
import { BookingRow } from '../queries.ts';
import { ACTIONS, BookingAction, BookingState, SavedBooking, stateAfter } from './actions.ts';
import { Bookings } from './Bookings.ts';
import { StatusBadge } from './columns.ts';
import { bookings, labelIn } from './reads.ts';

export const Asked = Schema.Struct({
	action: BookingAction,
	booking: BookingRow,
	turn: Schema.Int,
	open: Schema.Boolean
});

const ActionMessage = UiSchema.TaggedEnum({
	Asked: {},
	Typed: { text: Schema.String },
	Submitted: {},
	Answered: { answer: bookings.Answer },
	Closed: {},
	Settled: {}
});

type ActionMessage = typeof ActionMessage.Type;
type Contents = View.Children<ActionMessage, never>;

const BookingActionEvents = UiSchema.TaggedEnum({
	Saved: { booking: SavedBooking },
	Closed: {},
	Settled: {}
});

const questionOf = (action: (typeof ACTIONS)[BookingAction], booking: BookingRow) =>
	action.text?.(booking, labelIn(booking)) ?? '';

const EMPTY = { message: '', problem: null, commandId: null, status: null, run: Run.Idle() };

export const BookingActionSurface = Html.component({
	name: 'BookingActionSurface',
	props: Schema.Struct({ asked: Schema.NullOr(Asked), docks: Schema.Boolean }),
	model: Schema.Struct({
		message: Schema.String,
		problem: Schema.NullOr(Schema.String),
		commandId: Schema.NullOr(Schema.String),
		status: Schema.NullOr(BookingState),
		run: Run
	}),
	message: ActionMessage,
	events: BookingActionEvents,
	restore: false
}).make({
	init: () => EMPTY,
	onPropsChange: ({ asked }, previous) =>
		asked?.turn === previous.asked?.turn ? undefined : ActionMessage.Asked(),
	update: {
		Asked: () => EMPTY,
		Typed: ($, { text }) => $.set({ ...EMPTY, message: text }),
		Submitted: ($) => {
			const { asked } = $.props;
			if (!asked) return $.model;
			const message = $.model.message.trim();
			if (asked.action === 'Decline' && message === '')
				return $.set({ ...$.model, problem: 'Enter a reason.' });
			return $.set({ ...$.model, run: Run.Sending() }).run(
				bookings.RunAction.make({
					action: asked.action,
					record: asked.booking,
					typed: asked.action === 'Decline' ? { message } : {},
					commandId: $.model.commandId
				}).pipe(Command.map((answer) => ActionMessage.Answered({ answer })))
			);
		},
		Answered: ($, { answer }) => {
			const { asked } = $.props;
			if (!asked) return $.model;
			const { action, booking } = asked;
			const wanted = stateAfter(action);
			const refuse = (status: BookingState | null, reason: string) => {
				const title = `${booking.code} ${status === wanted ? 'is already' : 'was not'} ${wanted}`;
				return $.set({ ...$.model, status, run: Run.Refused({ title, reason }) });
			};
			return bookings.Answer.match(answer, {
				Saved: ({ at }) =>
					$.set(EMPTY)
						.send(ToastProvider, successToast(booking.id, `${booking.code} ${wanted}`))
						.emit(
							BookingActionEvents.Saved({
								booking: { id: booking.id, at, change: { status: wanted } }
							})
						),
				Refused: ({ rejection }) =>
					refuse(
						rejection._tag === 'StatusRefused' ? rejection.status : 'removed',
						refusalText(ACTIONS[action], rejection).text
					),
				Denied: () => refuse(null, 'You do not have the right to do this.'),
				Invalid: () =>
					$.set({ ...$.model, run: Run.Idle(), problem: 'This reason cannot be saved.' }),
				Unanswered: ({ commandId }) => $.set({ ...$.model, commandId, run: Run.Unanswered() })
			});
		},
		Closed: ($) => $.emit(BookingActionEvents.Closed()),
		Settled: ($) => $.emit(BookingActionEvents.Settled())
	},
	view: (h, { message, problem, status, run }) => {
		const { asked, docks } = h.props;
		const action = ACTIONS[asked?.action ?? 'Confirm'];
		const { title, submit, dismiss, danger } = action;
		const shape = shapeFor(DemoAdmin, Bookings, action);
		const field = h.id('reason');
		const badge: Contents = [asked && StatusBadge(h, status ?? asked.booking.status)];
		const body: Contents = [
			asked?.action === 'Decline' &&
				Field(
					h,
					{ id: field, label: 'Reason', error: problem ?? undefined },
					Textarea(h, {
						value: message,
						readonly: run._tag === 'Sending' || run._tag === 'Refused',
						invalid: problem !== null,
						onUpdate: ({ value }) => ActionMessage.Typed({ text: value })
					}).attrs({ id: field, 'aria-describedby': problem ? noteOf(field) : undefined })
				)
		];
		return Surface(h, {
			props: {
				open: asked?.open ?? false,
				shape: shape === 'page' ? 'panel' : shape,
				docks,
				framed: false,
				title: asked ? `${title.split(' ')[0]} ${asked.booking.code}` : '',
				text: asked ? questionOf(action, asked.booking) : '',
				submit,
				dismiss,
				danger,
				dirty: message.trim() !== '',
				run
			},
			onEmit: {
				Submitted: () => ActionMessage.Submitted(),
				Closed: () => ActionMessage.Closed(),
				Released: () => undefined,
				Settled: () => ActionMessage.Settled()
			},
			slots: { status: badge, body }
		});
	}
});

import * as Schema from 'effect/Schema';
import { Command, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Run, Surface, Textarea } from '#repo/ui';
import { BookingRow } from '../queries.ts';
import {
	ACTIONS,
	Answer,
	BookingAction,
	BookingState,
	RunBookingAction,
	SavedBooking
} from './actions.ts';
import { StatusBadge } from './columns.ts';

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
	Answered: { answer: Answer },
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

const EMPTY = { message: '', missing: false, commandId: null, status: null, run: Run.Idle() };

export const BookingActionSurface = Html.component({
	name: 'BookingActionSurface',
	props: Schema.Struct({ asked: Schema.NullOr(Asked), docks: Schema.Boolean }),
	model: Schema.Struct({
		message: Schema.String,
		missing: Schema.Boolean,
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
			if (asked.action === 'decline' && message === '') return $.set({ ...$.model, missing: true });
			return $.set({ ...$.model, run: Run.Sending() }).run(
				RunBookingAction.make({
					action: asked.action,
					bookingId: asked.booking.id,
					roomId: asked.booking.roomId,
					message,
					commandId: $.model.commandId
				}).pipe(Command.map((answer) => ActionMessage.Answered({ answer })))
			);
		},
		Answered: ($, { answer }) => {
			const { asked } = $.props;
			if (!asked) return $.model;
			const { action, booking } = asked;
			return Answer.match(answer, {
				Saved: ({ at }) =>
					$.set(EMPTY).emit(
						BookingActionEvents.Saved({
							booking: { id: booking.id, status: ACTIONS[action].status, at }
						})
					),
				Refused: ({ status, reason }) => {
					const wanted = ACTIONS[action].status;
					const title = `${booking.code} ${status === wanted ? 'is already' : 'was not'} ${wanted}`;
					return $.set({ ...$.model, status, run: Run.Refused({ title, reason }) });
				},
				Unanswered: ({ commandId }) => $.set({ ...$.model, commandId, run: Run.Unanswered() })
			});
		},
		Closed: ($) => $.emit(BookingActionEvents.Closed()),
		Settled: ($) => $.emit(BookingActionEvents.Settled())
	},
	view: (h, { message, missing, status, run }) => {
		const { asked, docks } = h.props;
		const { label, submit, dismiss, shape, danger, text } = ACTIONS[asked?.action ?? 'confirm'];
		const field = h.id('reason');
		const badge: Contents = [asked && StatusBadge(h, status ?? asked.booking.status)];
		const body: Contents = [
			asked?.action === 'decline' &&
				h.div.class('flex flex-col gap-3').children(
					h.label.class('w-fit text-sm font-medium').attr('for', field).children('Reason'),
					Textarea(h, {
						value: message,
						readonly: run._tag === 'Sending' || run._tag === 'Refused',
						onUpdate: ({ value }) => ActionMessage.Typed({ text: value })
					}).attrs({
						id: field,
						'aria-invalid': missing ? 'true' : undefined,
						'aria-describedby': missing ? `${field}-error` : undefined
					}),
					missing &&
						h.p
							.class('text-sm text-destructive')
							.attrs({ id: `${field}-error`, role: 'alert' })
							.children('Enter a reason.')
				)
		];
		return Surface(h, {
			props: {
				open: asked?.open ?? false,
				shape,
				docks,
				title: asked ? `${label.split(' ')[0]} ${asked.booking.code}` : '',
				text: asked ? text(asked.booking) : '',
				submit,
				dismiss,
				danger,
				dirty: message.trim() !== '',
				run
			},
			onEmit: {
				Submitted: () => ActionMessage.Submitted(),
				Closed: () => ActionMessage.Closed(),
				Settled: () => ActionMessage.Settled()
			},
			slots: { status: badge, body }
		});
	}
});

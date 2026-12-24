import { NewCommandId } from '@alchemy.run/domain/EffectUI';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import { Command, UiSchema } from 'effect/ui';
import { untilAnswered } from '#repo/ui';
import { Booking, BookingField } from '../booking.ts';
import { refusalOf } from './actions.ts';
import { fromInput, period, toInput } from './format.ts';
import { bookingReads, demo, ReadBooking } from './reads.ts';

export const Values = Schema.Struct({
	roomId: Schema.String,
	personId: Schema.String,
	teamId: Schema.String,
	start: Schema.String,
	end: Schema.String,
	code: Schema.String,
	reason: Schema.String
});
export type Values = typeof Values.Type;

export const Input = Schema.Literals(Struct.keys(Values.fields));
export type Input = typeof Input.Type;

export const Problem = Schema.Struct({ inputs: Schema.Array(Input), message: Schema.String });
export type Problem = typeof Problem.Type;

const NOTHING: Values = {
	roomId: '',
	personId: '',
	teamId: '',
	start: '',
	end: '',
	code: '',
	reason: ''
};

export const valuesOf = (booking: Booking | null): Values =>
	booking === null
		? NOTHING
		: {
				...Struct.pick(booking, ['roomId', 'personId', 'teamId', 'code', 'reason']),
				start: toInput(booking.start),
				end: toInput(booking.end)
			};

export const changedInputs = (values: Values, base: Booking | null) => {
	const before = valuesOf(base);
	return Input.literals.filter((input) => values[input] !== before[input]);
};

export const problemsIn = (values: Values): readonly Problem[] => {
	const missing = {
		roomId: 'Choose a room.',
		personId: 'Choose a person.',
		...(values.personId !== '' && { teamId: 'Choose a team.' }),
		start: 'Enter a start.',
		end: 'Enter an end.'
	};
	return [
		...Struct.keys(missing).flatMap((input) =>
			values[input] === '' ? [{ inputs: [input], message: missing[input] ?? '' }] : []
		),
		...(values.start !== '' && values.end !== '' && values.end <= values.start
			? [{ inputs: ['end' as const], message: 'The end must be after the start.' }]
			: [])
	];
};

export const SaveAnswer = UiSchema.TaggedEnum({
	Saved: { booking: Schema.NullOr(Booking), at: Schema.Number },
	Refused: { problem: Problem },
	ChangedMeanwhile: {
		booking: Booking,
		changes: Schema.Array(Schema.Struct({ field: BookingField, by: Schema.String }))
	},
	Removed: { reason: Schema.String },
	Unanswered: { commandId: Schema.String }
});

export class SaveBooking extends Command.Service<SaveBooking>()('bookings/SaveBooking', {
	args: {
		base: Schema.NullOr(Booking),
		values: Values,
		commandId: Schema.NullOr(Schema.String)
	},
	success: SaveAnswer,
	invalidates: () => bookingReads
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const submit = yield* demo.SubmitBooking;
			const change = yield* demo.ChangeBooking;
			const read = yield* ReadBooking;
			const newCommandId = yield* NewCommandId;
			return Effect.fn(function* ({ base, values, commandId: earlier }) {
				const commandId = earlier ?? (yield* newCommandId);
				const { roomId, ...editable } = {
					...values,
					code: values.code.trim(),
					reason: values.reason.trim(),
					start: fromInput(values.start),
					end: fromInput(values.end)
				};
				const send = () =>
					base === null
						? submit({ input: { bookingId: commandId, roomId, ...editable }, commandId })
						: change({
								input: {
									bookingId: base.id,
									roomId,
									revision: base.revision,
									changes: Struct.pick(
										editable,
										changedInputs(values, base).filter((input) => input !== 'roomId')
									)
								},
								commandId
							});
				const sent = yield* Effect.result(untilAnswered(Effect.suspend(send)));
				const now = yield* Clock.currentTimeMillis;
				if (sent._tag === 'Success')
					return SaveAnswer.Saved({ booking: sent.success.reply.booking, at: now });
				if (sent.failure._tag !== 'Rejected') return SaveAnswer.Unanswered({ commandId });
				const { rejection } = sent.failure;
				const refused = (inputs: readonly Input[], message: string) =>
					SaveAnswer.Refused({ problem: { inputs, message } });
				switch (rejection._tag) {
					case 'ChangedMeanwhile':
						return SaveAnswer.ChangedMeanwhile(rejection);
					case 'RoomOccupied':
						return refused(
							['start', 'end'],
							`The room is occupied on ${period(rejection.start, rejection.end)}.`
						);
					case 'EndNotAfterStart':
						return refused(['end'], 'The end must be after the start.');
					case 'CodeTaken':
						return refused(['code'], 'Another booking has this code.');
					case 'BookingMissing': {
						const record = yield* Effect.orElseSucceed(
							Effect.timeout(read({ input: { bookingId: base?.id ?? '' } }), '5 seconds'),
							() => null
						);
						return SaveAnswer.Removed({ reason: refusalOf('removed', record, now) });
					}
				}
			});
		})
	);
}

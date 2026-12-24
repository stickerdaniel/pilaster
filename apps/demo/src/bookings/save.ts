import * as Schema from 'effect/Schema';
import * as Struct from 'effect/Struct';
import type { Booking } from '../booking.ts';
import { fromInput, toInput } from './format.ts';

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
		...(values.start !== '' && values.end !== '' && fromInput(values.end) <= fromInput(values.start)
			? [{ inputs: ['end' as const], message: 'The end must be after the start.' }]
			: [])
	];
};

export const typedIn = (values: Values, base: Booking | null) => {
	const typed = {
		...values,
		code: values.code.trim(),
		reason: values.reason.trim(),
		start: fromInput(values.start),
		end: fromInput(values.end)
	};
	return Struct.pick(typed, base === null ? Input.literals : changedInputs(values, base));
};

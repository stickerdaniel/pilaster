import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { refusalText } from '#repo/core';
import { Command, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { followed, type ReadChoices } from '#repo/fields';
import {
	Checkbox,
	FocusFirstInput,
	noteOf,
	Run,
	successToast,
	Surface,
	ToastProvider
} from '#repo/ui';
import { Booking } from '../booking.ts';
import type { Directory } from '../queries.ts';
import { SavedBooking } from './actions.ts';
import { Create, Edit, INPUTS } from './Bookings.ts';
import { bookingInputs } from './fields.ts';
import { bookings, choicesIn, ReadBookingOptions, ShownBooking } from './reads.ts';
import { changedInputs, Input, Problem, problemsIn, typedIn, Values, valuesOf } from './save.ts';

const FormMessage = UiSchema.TaggedEnum({
	ChangedProps: {},
	LoadedOptions: {},
	Typed: { input: Input, value: Schema.String },
	ToggledAgain: { again: Schema.Boolean },
	Submitted: {},
	Answered: { answer: bookings.Answer },
	Closed: { leaving: Schema.Boolean },
	Released: {},
	Settled: {}
});
type FormMessage = typeof FormMessage.Type;

const FormEvents = UiSchema.TaggedEnum({
	Saved: { booking: SavedBooking, stays: Schema.Boolean },
	Closed: {},
	Released: {},
	Settled: {}
});

const FormProps = Schema.Struct({
	open: Schema.Boolean,
	booking: Schema.NullOr(ShownBooking),
	docks: Schema.Boolean
});
type FormProps = typeof FormProps.Type;

const FormModel = Schema.Struct({
	open: Schema.Boolean,
	seen: FormProps,
	options: Schema.UndefinedOr(ReadBookingOptions.success),
	base: Schema.NullOr(Booking),
	values: Values,
	notes: Schema.Record(Schema.String, Schema.Array(Schema.String)),
	problems: Schema.Array(Problem),
	again: Schema.Boolean,
	saved: Schema.Boolean,
	commandId: Schema.NullOr(Schema.String),
	run: Run
});
type FormModel = typeof FormModel.Type;

const DATE = 'Enter a date with a four-digit year.';
const REFUSED: Partial<Record<Input, string>> = { start: DATE, end: DATE };

const nameOf = (records: Directory['persons'] | Directory['rooms'] | undefined, id: string) =>
	records?.find((record) => record.id === id)?.name ?? '';

const namesOf = (
	options: Directory | undefined,
	{ roomId, personId, teamId }: Pick<Values, 'roomId' | 'personId' | 'teamId'>
) => {
	const person = options?.persons.find(({ id }) => id === personId);
	return {
		room: nameOf(options?.rooms, roomId),
		person: person?.name ?? '',
		team: person?.teams.find(({ id }) => id === teamId)?.name ?? ''
	};
};

const namesIn = ({ base, options, seen }: FormModel) =>
	base && (options ? namesOf(options, base) : seen.booking);

const labelsOf = (
	names: ReturnType<typeof namesOf> | null
): { readonly [id in Input]?: string } => ({
	roomId: names?.room,
	personId: names?.person,
	teamId: names?.team
});

const choicesFor = (options: Directory | undefined, input: string, values: Values) =>
	options ? choicesIn(options, input, { search: '', values }) : { entries: [], complete: false };

const noteUnder = (model: FormModel, input: Input) => {
	const { base, options, values } = model;
	if (base !== null && values[input] !== valuesOf(base)[input]) {
		const label = labelsOf(namesIn(model))[input];
		const was = bookingInputs[input].textOf(valuesOf(base)[input], label);
		return `Was ${was || 'empty'}`;
	}
	if (input === 'code') return 'Leave empty to get the next free code.';
	const teams = choicesFor(options, 'teamId', values).entries.length;
	return input === 'teamId' && teams > 1 ? `${teams} teams to choose from` : undefined;
};

const withNotes = (model: FormModel): FormModel => ({
	...model,
	notes: Object.fromEntries(
		Input.literals.map((input) => {
			const note = noteUnder(model, input);
			const shown = model.notes[input] ?? [];
			return [input, note === undefined || shown.includes(note) ? shown : [...shown, note]];
		})
	)
});

const lostFrom = <Entry extends { readonly id: string }>(
	entries: readonly Entry[],
	earlier: readonly Entry[] = []
) => earlier.filter(({ id }) => !entries.some((entry) => entry.id === id));

const withChosen = <Entry extends { readonly id: string }>(
	entries: readonly Entry[],
	earlier: readonly Entry[] | undefined,
	chosen: ReadonlyArray<string | undefined>
) => [...entries, ...lostFrom(entries, earlier).filter(({ id }) => chosen.includes(id))];

const optionsFor = ({ options, values, base }: FormModel, read: Directory): Directory => ({
	rooms: withChosen(read.rooms, options?.rooms, [values.roomId, base?.roomId]),
	persons: withChosen(read.persons, options?.persons, [values.personId, base?.personId])
});

const startWith = (seen: FormProps, options?: Directory) =>
	withNotes({
		open: seen.open,
		seen,
		options,
		base: seen.booking,
		values: valuesOf(seen.booking),
		notes: {},
		problems: [],
		again: false,
		saved: false,
		commandId: null,
		run: Run.Idle()
	});

const isDirty = ({ saved, values, base }: FormModel) =>
	!saved && changedInputs(values, base).length > 0;

const follow = (model: FormModel, props: FormProps): FormModel => {
	const { open, booking } = props;
	if (!open) return { ...model, open };
	const isNewer = (booking?.revision ?? 0) > (model.base?.revision ?? 0);
	const starts = !model.open || (isNewer && !isDirty(model) && model.run._tag === 'Idle');
	return starts && !booking?.removed
		? startWith(props, model.open ? model.options : undefined)
		: { ...model, seen: props };
};

const edit = (model: FormModel, input: Input, value: string) => {
	const touched = (other: Input) => other === input || bookingInputs[other].follows.includes(input);
	return withNotes({
		...model,
		values: followed(bookingInputs, input, { ...model.values, [input]: value }, (id, values) =>
			choicesFor(model.options, id, values)
		),
		problems: model.problems.filter(({ inputs }) => !inputs.some(touched)),
		commandId: null,
		run: Run.Idle()
	});
};

const Fields = Html.ref('Fields', 'div');

export const BookingForm = Html.component({
	name: 'BookingForm',
	props: FormProps,
	model: FormModel,
	message: FormMessage,
	events: FormEvents,
	restore: false,
	queries: {
		options: {
			query: ReadBookingOptions,
			args: ({ model: { open } }) => (open ? {} : undefined),
			onChange: () => FormMessage.LoadedOptions()
		}
	}
}).make({
	init: ({ props }) => follow({ ...startWith(props), open: false }, props),
	onPropsChange: () => FormMessage.ChangedProps(),
	update: {
		ChangedProps: ($) => follow($.model, $.props),
		LoadedOptions: ($) => {
			const options = Option.getOrUndefined(AsyncResult.value($.queries.options));
			return withNotes({ ...$.model, options: options && optionsFor($.model, options) });
		},
		Typed: ($, { input, value }) => edit($.model, input, value),
		ToggledAgain: ($, { again }) => $.evolve({ again: () => again }),
		Submitted: ($) => {
			const { model } = $;
			const problems = problemsIn(model.values);
			if (problems.length > 0) return $.set({ ...model, problems });
			if (!isDirty(model)) return $.emit(FormEvents.Closed());
			return $.set({ ...model, problems, run: Run.Sending() }).run(
				bookings.RunAction.make({
					action: (model.base === null ? Create : Edit).actionName,
					record: model.base,
					typed: typedIn(model.values, model.base),
					commandId: model.commandId
				}).pipe(Command.map((answer) => FormMessage.Answered({ answer })))
			);
		},
		Answered: ($, { answer }) => {
			const { model } = $;
			const { base, again, seen, options } = model;
			const idle = { ...model, run: Run.Idle() };
			const refuse = (reason: string) =>
				$.set({
					...model,
					run: Run.Refused({ title: `${base?.code ?? 'The booking'} was not saved`, reason })
				});
			return bookings.Answer.match(answer, {
				Saved: ({ reply, at }) => {
					const booking = reply?.booking ?? null;
					const saved = booking ?? base;
					if (!saved) return idle;
					const stays = again && base === null;
					const next = $.set(
						stays ? { ...startWith(seen, options), again } : { ...model, saved: true }
					)
						.send(
							ToastProvider,
							successToast(saved.id, `${saved.code} ${base === null ? 'created' : 'saved'}`)
						)
						.emit(
							FormEvents.Saved({
								booking: {
									id: saved.id,
									at,
									change: booking ? { ...booking, ...namesOf(options, booking) } : {}
								},
								stays
							})
						);
					return stays
						? next.run(FocusFirstInput.make({ ref: Fields }).pipe(Command.asNoop))
						: next;
				},
				Refused: ({ rejection }) => {
					const about = {
						label: (field: string, id: string) =>
							(field === 'teamId'
								? options?.persons.flatMap(({ teams }) => teams).find((team) => team.id === id)
										?.name
								: nameOf(options?.persons, id)) ?? ''
					};
					if (rejection._tag !== 'ChangedMeanwhile') {
						const { at, text } = refusalText(base === null ? Create : Edit, rejection, about);
						const inputs = Input.literals.filter((input) => at.includes(input));
						return inputs.length === 0
							? refuse(text)
							: $.set({ ...idle, problems: [{ inputs, message: text }] });
					}
					const { booking, changes } = rejection;
					const mine = changedInputs(model.values, base);
					const kept = Object.values<readonly Input[]>(INPUTS)
						.filter((inputs) => inputs.some((input) => mine.includes(input)))
						.flat();
					return withNotes({
						...idle,
						base: booking,
						notes: {},
						values: {
							...valuesOf(booking),
							...Object.fromEntries(kept.map((input) => [input, model.values[input]]))
						},
						problems: changes.map((change) => {
							const alone = { ...rejection, changes: [change] };
							const { at, text } = refusalText(Edit, alone, about);
							return {
								inputs: Input.literals.filter((input) => at.includes(input)),
								message: text
							};
						})
					});
				},
				Denied: () => refuse('You do not have the right to do this.'),
				Invalid: ({ inputs }) =>
					$.set({
						...idle,
						problems: Input.literals
							.filter((input) => inputs.includes(input))
							.map((input) => ({
								inputs: [input],
								message: REFUSED[input] ?? 'This value cannot be saved.'
							}))
					}),
				Unanswered: ({ commandId }) => $.set({ ...model, commandId, run: Run.Unanswered() })
			});
		},
		Closed: ($, { leaving }) => (leaving ? $.model : $.emit(FormEvents.Closed())),
		Released: ($) => $.emit(FormEvents.Released()),
		Settled: ($) => $.emit(FormEvents.Settled())
	},
	view: (h, model) => {
		const { open, seen, options, base, values, notes, problems, again, run } = model;
		const busy = run._tag !== 'Idle';
		const changes = changedInputs(values, base).length;
		const labels = labelsOf(options ? namesOf(options, values) : namesIn(model));
		const read = Option.getOrUndefined(AsyncResult.value(h.queries.options));
		const kept = read && {
			rooms: lostFrom(read.rooms, options?.rooms),
			persons: lostFrom(read.persons, options?.persons)
		};

		const inputs = Input.literals.map((input) => {
			const problem = problems.find(({ inputs }) => inputs.includes(input));
			const [noted] = problem?.inputs ?? [];
			return bookingInputs[input].input(h, {
				id: h.id(input),
				drafts: values,
				label: labels[input],
				kept: choicesFor(kept, input, values).entries,
				readOnly: base !== null && input === 'roomId',
				busy,
				autofocus: base !== null && input === 'personId',
				help: noteUnder(model, input),
				reserved: notes[input],
				error: noted === input ? problem?.message : undefined,
				invalid: problem !== undefined,
				describedBy: noted && noteOf(h.id(noted)),
				onChange: (value) => FormMessage.Typed({ input, value })
			});
		});
		const body: View.Children<FormMessage, ReadChoices> = [
			h.div.ref(Fields).class('flex flex-col gap-6').children(inputs)
		];

		return Surface(h, {
			props: {
				open,
				shape: 'panel',
				docks: seen.docks,
				framed: true,
				title: base === null ? 'New booking' : `Edit ${base.code}`,
				text: '',
				submit: base === null ? 'Create booking' : 'Save',
				dismiss: 'Cancel',
				danger: false,
				dirty: isDirty(model),
				run
			},
			onEmit: {
				Submitted: () => FormMessage.Submitted(),
				Closed: ({ leaving }) => FormMessage.Closed({ leaving }),
				Released: () => FormMessage.Released(),
				Settled: () => FormMessage.Settled()
			},
			slots: {
				status: [],
				body,
				aside: [
					base === null
						? Checkbox(h, {
								label: 'Create another',
								checked: again,
								readonly: busy,
								onToggle: ({ checked }) => FormMessage.ToggledAgain({ again: checked })
							})
						: h.p
								.class('text-muted-foreground tabular-nums')
								.attr('role', 'status')
								.children(
									changes === 0
										? 'No unsaved changes'
										: `${changes} unsaved ${changes === 1 ? 'change' : 'changes'}`
								)
				]
			}
		});
	}
});

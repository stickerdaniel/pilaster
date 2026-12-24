import * as Option from 'effect/Option';
import * as AsyncResult from 'effect/reactivity/AsyncResult';
import * as Schema from 'effect/Schema';
import { refusalText } from '#repo/core';
import { Command, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Checkbox,
	Combobox,
	Field,
	FocusFirstInput,
	Input as TextInput,
	noteOf,
	Run,
	Select,
	successToast,
	Surface,
	Textarea,
	ToastProvider
} from '#repo/ui';
import { Booking } from '../booking.ts';
import type { Directory } from '../queries.ts';
import { SavedBooking } from './actions.ts';
import { Create, Edit, INPUTS } from './Bookings.ts';
import { fullTime, initialsOf } from './format.ts';
import { bookings, ReadBookingOptions, ShownBooking } from './reads.ts';
import { changedInputs, Input, Problem, problemsIn, typedIn, Values, valuesOf } from './save.ts';

const FormMessage = UiSchema.TaggedEnum({
	ChangedProps: {},
	LoadedOptions: {},
	Typed: { input: Input, value: Schema.String },
	PickedPerson: { personId: Schema.String, teamIds: Schema.Array(Schema.String) },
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

const namesOf = (options: Directory | undefined, { roomId, personId, teamId }: Booking) => {
	const person = options?.persons.find(({ id }) => id === personId);
	return {
		room: nameOf(options?.rooms, roomId),
		person: person?.name ?? '',
		team: person?.teams.find(({ id }) => id === teamId)?.name ?? ''
	};
};

const namesIn = ({ base, options, seen }: FormModel) =>
	base && (options ? namesOf(options, base) : seen.booking);

const teamsIn = ({ options, values }: FormModel) =>
	options?.persons.find(({ id }) => id === values.personId)?.teams ?? [];

const noteUnder = (model: FormModel, input: Input) => {
	const { base, values } = model;
	if (base !== null && values[input] !== valuesOf(base)[input]) {
		const names = namesIn(model);
		const was = {
			roomId: names?.room,
			personId: names?.person,
			teamId: names?.team,
			start: fullTime(base.start),
			end: fullTime(base.end),
			code: base.code,
			reason: base.reason
		}[input];
		return `Was ${was || 'empty'}`;
	}
	if (input === 'code') return 'Leave empty to get the next free code.';
	const teams = teamsIn(model).length;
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

const withChosen = <Entry extends { readonly id: string }>(
	entries: readonly Entry[],
	earlier: readonly Entry[] | undefined,
	chosen: ReadonlyArray<string | undefined>
) => [
	...entries,
	...(earlier ?? []).filter(
		({ id }) => chosen.includes(id) && !entries.some((entry) => entry.id === id)
	)
];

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

const edit = (model: FormModel, values: Partial<Values>) =>
	withNotes({
		...model,
		values: { ...model.values, ...values },
		problems: model.problems.filter(({ inputs }) => !inputs.some((input) => input in values)),
		commandId: null,
		run: Run.Idle()
	});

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
			args: ({ model: { open } }) => (open ? { input: {} } : undefined),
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
		Typed: ($, { input, value }) => edit($.model, { [input]: value }),
		PickedPerson: ($, { personId, teamIds }) => {
			const { teamId } = $.model.values;
			const only = teamIds.length === 1 ? teamIds[0] : undefined;
			return edit($.model, {
				personId,
				teamId: teamIds.includes(teamId) ? teamId : (only ?? '')
			});
		},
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
		const readonly = run._tag !== 'Idle';
		const names = namesIn(model);
		const teams = teamsIn(model);
		const changes = changedInputs(values, base).length;

		const field = (input: Input, label: string) => {
			const id = h.id(input);
			const problem = problems.find(({ inputs }) => inputs.includes(input));
			const noted = problem?.inputs[0] === input;
			const help = noteUnder(model, input);
			return {
				options: {
					id,
					label,
					optional: input === 'code' || input === 'reason',
					error: noted ? problem.message : undefined,
					help,
					reserved: notes[input]
				},
				control: {
					id,
					invalid: problem !== undefined,
					describedBy: problem ? noteOf(h.id(problem.inputs[0] ?? input)) : help && noteOf(id)
				}
			};
		};

		const text = (input: Input, label: string, type = 'text') => {
			const { options, control } = field(input, label);
			return Field(
				h,
				options,
				TextInput(h, {
					class: values[input] === '' ? 'text-muted-foreground' : '',
					props: { value: values[input] },
					onUpdate: ({ value }) => FormMessage.Typed({ input, value })
				}).attrs({
					id: control.id,
					type,
					readonly: readonly ? '' : undefined,
					'aria-invalid': control.invalid ? 'true' : undefined,
					'aria-describedby': control.describedBy
				})
			);
		};

		const picker = (
			input: 'roomId' | 'personId',
			label: string,
			placeholder: string,
			items: Parameters<typeof Combobox>[1]['props']['items'],
			picked: (value: string) => FormMessage
		) => {
			const { options: about, control } = field(input, label);
			return Field(
				h,
				about,
				Combobox(h, {
					key: input,
					props: {
						...control,
						label,
						placeholder,
						items,
						value: values[input] || null,
						empty: options ? 'No matches.' : 'Loading...',
						readonly,
						autofocus: base !== null && input === 'personId'
					},
					onEmit: { Picked: ({ value }) => picked(value) }
				})
			);
		};

		const team = field('teamId', 'Team');
		const reason = field('reason', 'Reason');

		const body: View.Children<FormMessage, never> = [
			h.div
				.ref(Fields)
				.class('flex flex-col gap-6')
				.children(
					base === null
						? picker(
								'roomId',
								'Room',
								'Choose a room',
								(options?.rooms ?? []).map(({ id, name }) => ({ value: id, label: name })),
								(value) => FormMessage.Typed({ input: 'roomId', value })
							)
						: Field(
								h,
								{ id: h.id('roomId'), label: 'Room' },
								TextInput(h, {
									class: `bg-muted/50 dark:bg-muted/50 ${readonly ? '' : 'read-only:opacity-100'}`,
									props: { value: names?.room ?? '' }
								}).attrs({ id: h.id('roomId'), readonly: '' })
							),
					picker(
						'personId',
						'Person',
						'Choose a person',
						(
							options?.persons ?? (base && names ? [{ id: base.personId, name: names.person }] : [])
						).map(({ id, name }) => ({ value: id, label: name, initials: initialsOf(name) })),
						(personId) =>
							FormMessage.PickedPerson({
								personId,
								teamIds:
									options?.persons.find(({ id }) => id === personId)?.teams.map(({ id }) => id) ??
									[]
							})
					),
					Field(
						h,
						team.options,
						Select(h, {
							key: 'teamId',
							props: {
								...team.control,
								placeholder: values.personId === '' ? 'Choose a person first' : 'Choose a team',
								items: (options || !base || !names
									? teams
									: [{ id: base.teamId, name: names.team }]
								).map(({ id, name }) => ({ value: id, label: name })),
								value: values.teamId || null,
								disabled: values.personId === '',
								readonly,
								size: 'default',
								side: 'bottom'
							},
							onEmit: {
								Picked: ({ value }) => FormMessage.Typed({ input: 'teamId', value })
							}
						})
					),
					text('start', 'Start', 'datetime-local'),
					text('end', 'End', 'datetime-local'),
					text('code', 'Code'),
					Field(
						h,
						reason.options,
						Textarea(h, {
							value: values.reason,
							readonly,
							invalid: reason.control.invalid,
							onUpdate: ({ value }) => FormMessage.Typed({ input: 'reason', value })
						}).attrs({ id: reason.control.id, 'aria-describedby': reason.control.describedBy })
					)
				)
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
								readonly,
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

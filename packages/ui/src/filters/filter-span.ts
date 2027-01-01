import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Component, Subscription, UiSchema, type View } from 'effect/ui';
import { Html } from 'effect/ui/html';
import {
	Button,
	Checkbox,
	CheckIcon,
	cn,
	Field,
	Icon,
	Input,
	noteOf
} from '#repo/components/internal';
import {
	daysAfter,
	daysDuring,
	isDay,
	isNamed,
	isPresent,
	isSpan,
	isWithToday,
	lengthOf,
	TimeWord
} from '#repo/core/internal';
import { daySpan, type AnyBoundField } from '#repo/fields/internal';
import { capital, type Kit } from '../pages/kit.ts';
import { DAY, todayOf } from './filter-days.ts';

const Values = Schema.Array(Schema.Unknown);
const Kind = Schema.Literals(['number', 'day', 'time', 'text']);
const Part = Schema.Literals(['from', 'to']);
type Part = typeof Part.Type;

const SpanProps = Schema.Struct({
	field: Schema.String,
	kind: Kind,
	values: Values,
	none: Schema.NullOr(Schema.String),
	phone: Schema.Boolean
});
type SpanProps = typeof SpanProps.Type;

const Drafts = Schema.Struct({
	from: Schema.NullOr(Schema.String),
	to: Schema.NullOr(Schema.String)
});
type Drafts = typeof Drafts.Type;
const Typing = Schema.Struct({
	...Drafts.fields,
	ends: Schema.NullOr(Schema.Literals(['sent', 'landed']))
});
const START: typeof Typing.Type = { from: null, to: null, ends: null };

const SpanMessage = UiSchema.TaggedEnum({
	Typed: { part: Part, text: Schema.String },
	Paused: {},
	PressedEnter: {},
	Landed: {},
	Ended: {},
	PickedPeriod: { when: TimeWord },
	PickedDays: { from: Schema.String, to: Schema.String },
	ToggledNone: { checked: Schema.Boolean },
	ToggledFilled: { checked: Schema.Boolean }
});
const SpanEvents = UiSchema.TaggedEnum({ Changed: { values: Values }, Finished: {} });

export const HAS_A_VALUE = 'Has a value';

const LABELS = {
	number: { from: 'At least', to: 'At most' },
	day: { from: 'From', to: 'To' },
	time: { from: 'From', to: 'To' },
	text: { from: 'Contains', to: '' }
} as const;

const daysOf = (when: TimeWord) => {
	const today = todayOf();
	if (when === 'upcoming') return { from: today };
	if (when === 'past') return { to: daysAfter(today, -1) };
	if (isNamed(when)) return daysDuring(when, today);
	return { from: daysAfter(today, 1 - lengthOf(when) / DAY), to: today };
};

const spanIn = (value: unknown): { readonly from?: unknown; readonly to?: unknown } | undefined => {
	if (isWithToday(value)) return daysDuring(value, todayOf());
	return isSpan(value) ? value : undefined;
};

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

const Calendar = Component.lazy('Calendar', () =>
	import('./filter-calendar.ts').then(({ FilterCalendar }) => FilterCalendar)
);

const givenIn = (values: readonly unknown[]) =>
	values.filter((value) => value !== null && !isPresent(value));

const textsIn = ({ kind, values }: SpanProps, { draft }: AnyBoundField) => {
	const [value] = givenIn(values);
	if (kind === 'text')
		return {
			from: value === undefined ? '' : (value as { readonly contains: string }).contains,
			to: ''
		};
	const { from, to } = spanIn(value) ?? {};
	const textOf = (bound: unknown) =>
		bound === undefined ? '' : kind === 'number' ? draft(bound) : String(bound);
	return { from: textOf(from), to: textOf(to) };
};

const readIn = (props: SpanProps, field: AnyBoundField, drafts: Drafts) => {
	const texts = textsIn(props, field);
	const [from, to] = [drafts.from ?? texts.from, drafts.to ?? texts.to].map((text) => text.trim());
	const shown = { from: drafts.from ?? texts.from, to: drafts.to ?? texts.to };
	if (drafts.from === null && drafts.to === null)
		return { shown, faults: {}, given: props.values.filter((value) => value !== null) };
	const filled = props.values.filter(isPresent);
	if (props.kind === 'text')
		return { shown, faults: {}, given: from ? [{ contains: from }] : filled };
	const boundOf = (text = '') => {
		if (text === '') return undefined;
		if (props.kind === 'number') return (field.parse(text) as number | undefined) ?? null;
		return isDay(text) && /^[1-9]/.test(text) ? text : null;
	};
	const [first, last] = [boundOf(from), boundOf(to)];
	const isTurned =
		first !== undefined && first !== null && last !== undefined && last !== null && first > last;
	const wrong = props.kind === 'number' ? field.invalid : 'Enter a day.';
	const least =
		typeof first === 'number'
			? `Enter ${field.text({ value: first })} or more.`
			: `Choose ${daySpan(String(first))} or later.`;
	const faults = {
		...(first === null && { from: wrong }),
		...(last === null ? { to: wrong } : isTurned && { to: least })
	};
	const span = {
		...(first !== undefined && { from: first }),
		...(last !== undefined && { to: last })
	};
	return { shown, faults, given: Object.keys(span).length > 0 ? [span] : filled };
};

export const filterSpanOf = (kit: Kit) => {
	const read = (props: SpanProps, drafts: Drafts) => readIn(props, kit.field(props.field), drafts);
	const changedBy = (props: SpanProps, drafts: Drafts) => {
		const { faults, given } = read(props, drafts);
		const values = [...given, ...(props.values.includes(null) ? [null] : [])];
		return Object.keys(faults).length > 0 || isSame(values, props.values) ? undefined : values;
	};

	return Html.component({
		name: 'FilterSpan',
		props: SpanProps,
		model: Typing,
		message: SpanMessage,
		events: SpanEvents,
		restore: false
	}).make({
		init: () => START,
		onPropsChange: ({ values }, previous) =>
			isSame(values, previous.values) ? undefined : SpanMessage.Landed(),
		update: {
			Typed: ($, { part, text }) => $.evolve({ [part]: text }),
			Paused: ($) => {
				const values = changedBy($.props, $.model);
				return values ? $.emit(SpanEvents.Changed({ values })) : $.model;
			},
			PressedEnter: ($) => {
				const values = changedBy($.props, $.model);
				const { faults } = read($.props, $.model);
				if (Object.keys(faults).length > 0) return $.model;
				return values
					? $.evolve({ ends: 'sent' }).emit(SpanEvents.Changed({ values }))
					: $.emit(SpanEvents.Finished());
			},
			Landed: ($) => ($.model.ends ? $.set({ ...START, ends: 'landed' }) : $.model),
			Ended: ($) => $.set(START).emit(SpanEvents.Finished()),
			PickedPeriod: ($, { when }) => {
				const { kind, values } = $.props;
				const value = kind === 'time' ? when : daysOf(when);
				const others = values.includes(null) ? [null] : [];
				const isSet = values.some((each) => isSame(each, value));
				return $.set(START).emit(
					SpanEvents.Changed({ values: isSet ? others : [value, ...others] })
				);
			},
			PickedDays: ($, { from, to }) =>
				$.set(START).emit(
					SpanEvents.Changed({
						values: [{ from, to }, ...($.props.values.includes(null) ? [null] : [])]
					})
				),
			ToggledNone: ($, { checked }) => {
				const { faults, given } = read($.props, $.model);
				const known = Object.keys(faults).length > 0 ? givenIn($.props.values) : given;
				return $.emit(
					SpanEvents.Changed({ values: [...givenIn(known), ...(checked ? [null] : [])] })
				);
			},
			ToggledFilled: ($, { checked }) =>
				$.set(START).emit(SpanEvents.Changed({ values: checked ? [{ not: null }] : [] }))
		},
		subscriptions: ({ model, props }) => {
			const values = changedBy(props, model);
			return [
				model.ends === 'landed' &&
					Subscription.make('ended', null, () =>
						Stream.fromEffect(Effect.as(Effect.sleep('1 millis'), SpanMessage.Ended()))
					),
				values &&
					Subscription.make('typed', JSON.stringify(values), () =>
						Stream.fromEffect(Effect.as(Effect.sleep('300 millis'), SpanMessage.Paused()))
					)
			];
		},
		view: (h, drafts) => {
			const { kind, values, none, phone, field: id } = h.props;
			const field = kit.field(id);
			const {
				shown,
				faults
			}: { shown: Record<Part, string>; faults: Partial<Record<Part, string>> } = read(
				h.props,
				drafts
			);
			const isOfDays = kind === 'day' || kind === 'time';
			const line = (part: Part) => {
				const [inputId, error] = [h.id(part), faults[part]];
				return Field(
					h,
					{ id: inputId, label: LABELS[kind][part], error },
					Input(h, {
						class: 'max-md:h-10',
						props: { value: shown[part] },
						onUpdate: ({ value }) => SpanMessage.Typed({ part, text: value })
					})
						.attrs({
							id: inputId,
							type: isOfDays ? 'date' : 'text',
							inputmode: kind === 'number' && field.kind !== 'duration' ? 'decimal' : undefined,
							autocomplete: 'off',
							'aria-invalid': error === undefined ? undefined : 'true',
							'aria-describedby': error === undefined ? undefined : noteOf(inputId)
						})
						.on('blur', SpanMessage.Paused())
						.on(
							'keydown',
							({ key, composing }) =>
								key === 'Enter' && !composing ? SpanMessage.PressedEnter() : undefined,
							{ preventDefault: true }
						)
				).key(part);
			};
			const periods = (): View.Content<typeof SpanMessage.Type> =>
				h.div
					.key('periods')
					.class(
						phone ? 'grid grid-cols-2 gap-2 px-4 py-3' : 'flex w-40 shrink-0 flex-col border-r p-1'
					)
					.attrs({ role: 'group', 'aria-label': 'Periods' })
					.children(
						TimeWord.literals.map((when) => {
							const isSet = values.some((value) =>
								isSame(value, kind === 'time' ? when : daysOf(when))
							);
							return Button(h, {
								variant: phone ? 'outline' : 'ghost',
								size: phone ? 'default' : 'sm',
								class: cn('justify-between px-2 font-normal', isSet && 'bg-muted', phone && 'h-10'),
								onPress: SpanMessage.PickedPeriod({ when })
							})
								.key(when)
								.attr('aria-pressed', `${isSet}`)
								.children(capital(when), isSet && Icon(h, CheckIcon));
						})
					);
			const [span] = values.flatMap((value) => spanIn(value) ?? []) as ReadonlyArray<{
				readonly from?: string;
				readonly to?: string;
			}>;
			return h.div
				.class('flex min-h-0 flex-auto flex-col overflow-y-auto outline-hidden')
				.attr('tabindex', '-1')
				.children(
					h.div.class(isOfDays && !phone ? 'flex' : 'flex flex-col').children(
						isOfDays && periods(),
						h.div.class('flex min-w-0 flex-1 flex-col gap-3 p-3 max-md:p-4').children(
							h.div
								.class(cn('grid items-start gap-3', kind !== 'text' && 'grid-cols-2'))
								.children(line('from'), kind !== 'text' && line('to')),
							kind === 'number' &&
								h.p
									.class('text-xs text-pretty text-muted-foreground')
									.children('Leave one empty to set only the other.'),
							isOfDays &&
								!phone &&
								Calendar(h, {
									key: 'calendar',
									props: { from: span?.from ?? null, to: span?.to ?? null, today: todayOf() },
									onEmit: { Picked: ({ from, to }) => SpanMessage.PickedDays({ from, to }) },
									fallback: ({ _tag }) =>
										h.div
											.attr('style', 'height:16rem')
											.children(
												_tag === 'Failure' &&
													h.p
														.attr('role', 'alert')
														.children('The calendar did not arrive. Type the days instead.')
											)
								})
						)
					),
					none !== null &&
						h.div.class('border-t px-4 py-1').children(
							Checkbox(h, {
								label: none,
								class: 'w-full font-normal max-md:min-h-11',
								checked: values.includes(null),
								readonly: false,
								onToggle: ({ checked }) => SpanMessage.ToggledNone({ checked })
							}),
							Checkbox(h, {
								label: HAS_A_VALUE,
								class: 'w-full font-normal max-md:min-h-11',
								checked: values.some(isPresent),
								readonly: false,
								onToggle: ({ checked }) => SpanMessage.ToggledFilled({ checked })
							})
						)
				);
		}
	});
};
